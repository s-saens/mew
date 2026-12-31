import { uiText, getUiLocale } from '@mew/ui/i18n-core'
import type { TreeNode } from '@mew/editor'
import type { MentionOption } from '../components/MentionTextarea'
import { UPLOADED_ATTACHMENT_PATH } from '../../shared/agent-attachment.ts'
import { WORKSPACE_PROJECT } from './active-project.ts'
import { documentReference, projectReference } from './agent-attachments.ts'

const FOCUSED_FILE = -1
const SUBPROJECT = 0
const FOLDER = 1
const FILE = 2

const CURRENT_PROJECT = 0
const REGISTERED_PROJECT = 1
const DISCOVERED_SUBPROJECT = 2

function fileToken(project: string, path: string, name: string): string {
  // Brackets in route filenames such as [id].tsx would end a plain reference.
  return /[[\]\r\n]/.test(path) || UPLOADED_ATTACHMENT_PATH.test(path)
    ? documentReference(project, path, name)
    : `[[${project}:${path}]]`
}

/**
 * 에이전트 입력의 @ 목록. 하위 프로젝트로 지정된 트리 노드는 대괄호 토큰을 한 줄로 넣고,
 * 나머지 폴더·파일과 Documents는 각 스코프의 파일 참조 토큰을 쓴다.
 */
export function agentInputMentionOptions(
  tree: TreeNode[],
  project: string,
  focusedFilePath: string | null = null,
  documentsTree: TreeNode[] = [],
  locale = getUiLocale(),
  workspaceTree: TreeNode[] = [],
): MentionOption[] {
  const options = new Map<string, MentionOption>()

  // 에디터가 마지막으로 가리킨 파일은 트리가 아직 지연 로드된 폴더 안에 있어도 바로 멘션할 수 있다.
  // AgentPanel은 워크스페이스 밖 preview 탭을 넘기지 않으므로 이 토큰은 항상 현재 프로젝트를 가리킨다.
  if (focusedFilePath) {
    const name = focusedFilePath.split('/').pop() ?? focusedFilePath
    options.set(`file:${project}:${focusedFilePath}`, {
      id: `file:${project}:${focusedFilePath}`,
      label: name,
      path: focusedFilePath,
      hint: project === 'docs' ? `Documents/${focusedFilePath}` : focusedFilePath,
      hintTruncateStart: true,
      insert: fileToken(project, focusedFilePath, name),
      sortPriority: FOCUSED_FILE,
    })
  }

  const visit = (nodes: TreeNode[], scope: string) => {
    for (const node of nodes) {
      if (node.project && scope !== 'docs') {
        const id = `project:${node.name}`
        if (!options.has(id)) {
          options.set(id, {
            id,
            label: node.name,
            hint: uiText("하위 프로젝트", undefined, locale),
            insert: `[${node.name}]`,
            insertSuffix: '\n',
            sortPriority: SUBPROJECT,
          })
        }
      } else {
        const id = `${node.type}:${scope}:${node.path}`
        // 위에서 넣은 마지막 포커스 파일은 파일 일반 우선순위로 덮어쓰지 않는다.
        if (!options.has(id)) {
          options.set(id, {
            id,
            label: node.name,
            hint: `${scope === 'docs' ? 'Documents/' : ''}${node.path}${node.type === 'dir' ? '/' : ''}`,
            hintTruncateStart: true,
            path: node.path,
            insert: fileToken(scope, node.path, node.name),
            sortPriority: node.type === 'dir' ? FOLDER : FILE,
          })
        }
      }
      if (node.children) visit(node.children, scope)
    }
  }

  visit(tree, project)
  visit(documentsTree, 'docs')
  visit(workspaceTree, WORKSPACE_PROJECT)
  return [...options.values()]
}

/**
 * 에이전트 입력의 # 목록. 등록된 프로젝트와 현재 트리의 하위 프로젝트를
 * [[mew-project:...]] 참조 토큰으로 넣는다.
 */
export function agentInputProjectMentionOptions(
  projects: { path: string; name: string }[],
  currentWorkspacePath: string | null = null,
  tree: TreeNode[] = [],
): MentionOption[] {
  const options = new Map<string, MentionOption>()

  for (const item of projects) {
    const id = `project-ref:${item.path}`
    if (options.has(id)) continue
    options.set(id, {
      id,
      label: item.name,
      hint: item.path,
      hintTruncateStart: true,
      insert: projectReference(item.path, item.name),
      sortPriority: item.path === currentWorkspacePath ? CURRENT_PROJECT : REGISTERED_PROJECT,
    })
  }

  const visit = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.project && currentWorkspacePath) {
        const base = currentWorkspacePath.replace(/\/+$/, '')
        const fullPath = `${base}/${node.path.replace(/^\/+/, '')}`
        const id = `project-ref:${fullPath}`
        if (!options.has(id)) {
          options.set(id, {
            id,
            label: node.name,
            hint: fullPath,
            hintTruncateStart: true,
            insert: projectReference(fullPath, node.name),
            sortPriority: DISCOVERED_SUBPROJECT,
          })
        }
      }
      if (node.children) visit(node.children)
    }
  }
  visit(tree)

  return [...options.values()]
}
