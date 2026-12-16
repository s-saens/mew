import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { EditPencil } from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import { useContext, useState } from 'react'
import { AudioNode, VideoNode } from '../MediaNodes'
import { ImageEditingContext, ImageSourceContext } from './image-source-context'

/** Resolve playback URLs in the view while the shared schema retains the document-relative src. */
function MediaView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
  const resolve = useContext(ImageSourceContext)
  const Tag = node.type.name === 'audio' ? 'audio' : 'video'
  const editing = useContext(ImageEditingContext)
  const [session, setSession] = useState<{ scope: object; src: string }>()
  const src = resolve(node.attrs.src ?? '')
  const render = Tag === 'video' && editor.isEditable && editing?.renderDrawingEditor
  return <NodeViewWrapper className="relative">
    <Tag src={src} controls />
    {render && <button type="button" contentEditable={false} aria-label={uiText('편집')} data-tip={uiText('편집')}
      className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/85"
      onClick={() => setSession({ scope: editing.scope, src })}><EditPencil width={18} height={18} /></button>}
    {render && session?.scope === editing.scope && session.src === src && render({
      initialImage: { src, name: node.attrs.src.split('/').pop() },
      onClose: () => setSession(undefined),
      onSave: async file => {
        const { url } = await editing.upload(file)
        const pos = getPos()
        if (editor.isDestroyed || !editor.isEditable || pos === undefined || editor.state.doc.nodeAt(pos) !== node) {
          throw new Error(uiText('문서가 변경되었습니다. 그림판을 다시 여세요.'))
        }
        updateAttributes({ src: url })
      },
    })}
  </NodeViewWrapper>
}

const addNodeView = () => ReactNodeViewRenderer(MediaView)
export const EditorAudio = AudioNode.extend({ addNodeView })
export const EditorVideo = VideoNode.extend({ addNodeView })
