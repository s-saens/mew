import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ContentBlock, PromptCapabilities } from '@agentclientprotocol/sdk'
import {
  AGENT_AUDIO_MIME_TYPES,
  AGENT_ATTACHMENT_PROJECT,
  AGENT_IMAGE_MIME_TYPES,
  MAX_AGENT_AUDIO_BYTES,
  MAX_AGENT_IMAGE_BYTES,
  guessAttachmentMimeType,
  isUploadedAttachmentRef,
  matchUploadedAttachmentTokens,
  type AgentAttachmentInput,
} from '../shared/agent-attachment.ts'
import { resolveAgentAttachmentPath } from './agent-attachments.ts'
import { WORKSPACE_PROJECT, pathsForWorkspace, resolveProjectPath, workspaceContext } from './paths.ts'

export type PromptImage = { data: string; mimeType: string }
export type PromptImageRef = { path: string; mimeType: string }

const MAX_INLINE_MEDIA_BYTES_PER_PROMPT = 40 * 1024 * 1024

type ResolvedAttachmentFile = { absPath: string; size: number }

async function resolveAttachmentFile(
  workspaceRoot: string,
  account: string | null,
  project: string,
  relPath: string,
): Promise<ResolvedAttachmentFile | null> {
  if (!isUploadedAttachmentRef(project, relPath)) return null
  let absPath: string | null
  if (project === AGENT_ATTACHMENT_PROJECT) {
    absPath = resolveAgentAttachmentPath(relPath)
  } else {
    try {
      absPath = workspaceContext.run(pathsForWorkspace(workspaceRoot, account), () => resolveProjectPath(project, relPath))
    } catch {
      return null
    }
  }
  if (!absPath) return null
  try {
    const stat = await fs.stat(absPath)
    return stat.isFile() ? { absPath, size: stat.size } : null
  } catch {
    return null
  }
}

function resourceLinkBlock(absPath: string, mimeType: string): ContentBlock {
  return {
    type: 'resource_link',
    uri: pathToFileURL(absPath).href,
    name: path.basename(absPath),
    ...(mimeType ? { mimeType } : {}),
  }
}

function collectAttachments(
  promptText: string,
  images: PromptImage[],
  imageRefs: PromptImageRef[],
  attachments: AgentAttachmentInput[] | undefined,
): { entries: AgentAttachmentInput[]; usedImages: Set<PromptImage> } {
  const entries: AgentAttachmentInput[] = []
  const seen = new Set<string>()
  const usedImages = new Set<PromptImage>()

  const claimImageByPath = (relPath: string): PromptImage | undefined => {
    for (let i = 0; i < imageRefs.length; i++) {
      const candidate = images[i]
      if (imageRefs[i]?.path === relPath && candidate && !usedImages.has(candidate)) {
        usedImages.add(candidate)
        return candidate
      }
    }
    return undefined
  }

  const pushEntry = (project: string, relPath: string, mimeType: string, image?: PromptImage) => {
    if (!isUploadedAttachmentRef(project, relPath)) return
    const key = `${project}\0${relPath}`
    if (seen.has(key)) return
    seen.add(key)
    if (image) usedImages.add(image)
    entries.push({ project, path: relPath, mimeType, image: image ?? claimImageByPath(relPath) })
  }

  for (const file of attachments ?? []) {
    pushEntry(file.project, file.path, file.mimeType, file.image)
  }

  if (!attachments?.length) {
    for (let i = 0; i < imageRefs.length; i++) {
      const ref = imageRefs[i]
      const image = images[i]
      if (ref) pushEntry(WORKSPACE_PROJECT, ref.path, ref.mimeType, image && !usedImages.has(image) ? image : undefined)
    }
  }

  for (const match of matchUploadedAttachmentTokens(promptText)) {
    pushEntry(match.project, match.path, '')
  }

  return { entries, usedImages }
}

/** Build ACP prompt content blocks from text, inline images, and uploaded workspace attachments based on runtime promptCapabilities. */
export async function buildAgentPromptContentBlocks(options: {
  promptText: string
  context?: string
  images?: PromptImage[]
  imageRefs?: PromptImageRef[]
  attachments?: AgentAttachmentInput[]
  promptCapabilities?: PromptCapabilities
  workspaceRoot: string
  account: string | null
}): Promise<ContentBlock[]> {
  const images = options.images ?? []
  const imageRefs = options.imageRefs ?? []
  const canImage = options.promptCapabilities?.image === true
  const canAudio = options.promptCapabilities?.audio === true

  const blocks: ContentBlock[] = [
    { type: 'text', text: options.promptText },
    ...(options.context ? [{ type: 'text' as const, text: options.context }] : []),
  ]

  const { entries, usedImages } = collectAttachments(options.promptText, images, imageRefs, options.attachments)
  let remainingInlineBytes = MAX_INLINE_MEDIA_BYTES_PER_PROMPT

  for (const entry of entries) {
    const mimeType = guessAttachmentMimeType(entry.path, entry.image?.mimeType || entry.mimeType)
    const diskFile = await resolveAttachmentFile(options.workspaceRoot, options.account, entry.project, entry.path)

    if (AGENT_IMAGE_MIME_TYPES.has(mimeType)) {
      if (canImage) {
        if (entry.image?.data) {
          blocks.push({ type: 'image', data: entry.image.data, mimeType: entry.image.mimeType })
          continue
        }
        if (diskFile && diskFile.size > 0 && diskFile.size <= MAX_AGENT_IMAGE_BYTES && diskFile.size <= remainingInlineBytes) {
          try {
            const data = (await fs.readFile(diskFile.absPath)).toString('base64')
            remainingInlineBytes -= diskFile.size
            blocks.push({ type: 'image', data, mimeType })
            continue
          } catch {
            // Fall through to resource_link if the file cannot be read inline.
          }
        }
      }
      if (diskFile) blocks.push(resourceLinkBlock(diskFile.absPath, mimeType))
      continue
    }

    if (AGENT_AUDIO_MIME_TYPES.has(mimeType) || mimeType.startsWith('audio/')) {
      if (canAudio && diskFile && diskFile.size > 0 && diskFile.size <= MAX_AGENT_AUDIO_BYTES && diskFile.size <= remainingInlineBytes) {
        try {
          const data = (await fs.readFile(diskFile.absPath)).toString('base64')
          remainingInlineBytes -= diskFile.size
          blocks.push({ type: 'audio', data, mimeType })
          continue
        } catch {
          // Fall through to resource_link if the file cannot be read inline.
        }
      }
      if (diskFile) blocks.push(resourceLinkBlock(diskFile.absPath, mimeType))
      continue
    }

    if (diskFile) {
      blocks.push(resourceLinkBlock(diskFile.absPath, mimeType))
    }
  }

  if (canImage) {
    for (const image of images) {
      if (!usedImages.has(image)) {
        blocks.push({ type: 'image', data: image.data, mimeType: image.mimeType })
      }
    }
  }

  return blocks
}
