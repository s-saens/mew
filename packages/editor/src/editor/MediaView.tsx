import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { useContext } from 'react'
import { AudioNode, VideoNode } from '../MediaNodes'
import { ImageSourceContext } from './image-source-context'

/** Resolve playback URLs in the view while the shared schema retains the document-relative src. */
function MediaView({ node }: NodeViewProps) {
  const resolve = useContext(ImageSourceContext)
  const Tag = node.type.name === 'audio' ? 'audio' : 'video'
  return <NodeViewWrapper><Tag src={resolve(node.attrs.src ?? '')} controls /></NodeViewWrapper>
}

const addNodeView = () => ReactNodeViewRenderer(MediaView)
export const EditorAudio = AudioNode.extend({ addNodeView })
export const EditorVideo = VideoNode.extend({ addNodeView })
