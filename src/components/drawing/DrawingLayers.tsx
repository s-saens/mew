import { MenuReorderHandle, useDragReorder } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { Eye, EyeClosed, Import, Plus, Trash, Xmark } from 'iconoir-react'
import { useContext, useEffect, useRef, useState } from 'react'
import { LiveEditContext } from './live-edit'
import { drawingId, drawingLayers, MAX_LAYERS, moveLayer, moveToLayer, setLayers, type DrawingDocument, type DrawingLayer } from './model'

const layerName = (layer: DrawingLayer) => layer.name || uiText('레이어 {p0}', { p0: 1 })

/** Lists layers top first, the reverse of their paint order. */
export function DrawingLayers({ document: drawing, activeId, selected, onActivate, onEdit, onClose }: {
  document: DrawingDocument; activeId: string; selected: readonly string[]
  onActivate: (id: string) => void; onEdit: (update: (document: DrawingDocument) => DrawingDocument) => void; onClose: () => void
}) {
  const layers = drawingLayers(drawing), rows = [...layers].reverse()
  const [renaming, setRenaming] = useState<string | null>(null)
  const liveEdit = useContext(LiveEditContext)
  const liveEditRef = useRef(liveEdit); liveEditRef.current = liveEdit
  const move = (from: number, to: number) => {
    const layer = rows[from]
    if (layer && to >= 0 && to < rows.length) onEdit(current => moveLayer(current, layer.id, rows.length - 1 - to))
  }
  const drag = useDragReorder({ axis: 'y', handleOnly: true, onReorder: (from, to) => liveEdit(() => move(from, to)) })
  const dragging = drag.dragIndex !== null
  // Drop, cancellation, and unmounting all finish the undo step.
  useEffect(() => dragging ? () => liveEditRef.current(null) : undefined, [dragging])

  const patch = (id: string, change: Partial<DrawingLayer>) =>
    onEdit(current => setLayers(current, drawingLayers(current).map(layer => layer.id === id ? { ...layer, ...change } : layer)))
  const add = () => {
    const names = new Set(layers.map(layerName))
    let number = layers.length + 1
    while (names.has(uiText('레이어 {p0}', { p0: number }))) number++
    const layer = { id: drawingId(), name: uiText('레이어 {p0}', { p0: number }), visible: true }
    onEdit(current => setLayers(current, drawingLayers(current).flatMap(item => item.id === activeId ? [item, layer] : [item])))
    onActivate(layer.id)
  }
  const remove = () => {
    const index = layers.findIndex(layer => layer.id === activeId)
    onEdit(current => setLayers(current, drawingLayers(current).filter(layer => layer.id !== activeId)))
    onActivate((layers[index - 1] ?? layers[index + 1]).id)
  }

  return <div className="drawing-panel drawing-panel-layers mew-overlay-surface bg-surface" data-drawing-panel role="group" aria-label={uiText('레이어')}
    onKeyDown={event => { if (event.key === ' ') event.stopPropagation() }}>
    <div className="drawing-panel-heading"><strong>{uiText('레이어')}</strong><div>
      <button type="button" className="drawing-icon" aria-label={uiText('선택한 개체를 이 레이어로 이동')} data-tip={uiText('선택한 개체를 이 레이어로 이동')} disabled={!selected.length} onClick={() => onEdit(current => moveToLayer(current, selected, activeId))}><Import /></button>
      <button type="button" className="drawing-icon" aria-label={uiText('레이어 추가')} data-tip={uiText('레이어 추가')} disabled={layers.length >= MAX_LAYERS} onClick={add}><Plus /></button>
      <button type="button" className="drawing-icon" aria-label={uiText('레이어 삭제')} data-tip={uiText('레이어 삭제')} disabled={layers.length < 2} onClick={remove}><Trash /></button>
      <button type="button" className="drawing-icon" aria-label={uiText('닫기')} onClick={onClose}><Xmark /></button>
    </div></div>
    <div className="drawing-layer-list">{rows.map((layer, index) => {
      const { ref, ...handleProps } = drag.getItemProps(index)
      const name = layerName(layer), visibility = uiText(layer.visible ? '{p0} 숨기기' : '{p0} 표시', { p0: name })
      return <div key={layer.id} ref={ref} className="drawing-layer" data-drawing-layer={layer.id} data-active={layer.id === activeId || undefined} data-hidden={!layer.visible || undefined}>
        <MenuReorderHandle {...handleProps} aria-label={`${name} · ${uiText('드래그해서 순서 변경')}`} onMove={direction => move(index, index + direction)} />
        <button type="button" className="drawing-icon" aria-label={visibility} data-tip={visibility} onClick={() => patch(layer.id, { visible: !layer.visible })}>{layer.visible ? <Eye /> : <EyeClosed />}</button>
        {renaming === layer.id
          ? <input className="drawing-layer-name" aria-label={uiText('레이어 이름')} autoFocus maxLength={120} defaultValue={name} onFocus={event => event.target.select()}
            onBlur={event => { const next = event.target.value.trim(); if (next && next !== name) patch(layer.id, { name: next }); setRenaming(null) }}
            onKeyDown={event => {
              event.stopPropagation()
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') event.currentTarget.value = name
              if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.currentTarget.blur() }
            }} />
          : <button type="button" className="drawing-layer-name" aria-pressed={layer.id === activeId} data-tip={uiText('더블클릭해서 이름 변경')} onClick={() => onActivate(layer.id)} onDoubleClick={() => setRenaming(layer.id)}
            onKeyDown={event => { if (event.key === 'F2') { event.preventDefault(); setRenaming(layer.id) } }}>{name}</button>}
      </div>
    })}</div>
  </div>
}
