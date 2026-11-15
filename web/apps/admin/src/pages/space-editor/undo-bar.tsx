import { Redo2, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { ObjButton } from '../../objects/components.tsx'

/**
 * 编辑页唯一的撤销 / 重做一对（二期 2C）。
 * 按下去撤谁由调用方按「本地未保存改动 → 服务端最近一次可撤回操作」决定；
 * 悬停或聚焦时按钮自身的文字变成将被撤的那一步名称，不弹说明气泡。
 */

function stepText(prefix: string, label: string | undefined) {
  return label ? `${prefix}：${label}` : prefix
}

export function UndoRedoButtons({
  canUndo,
  undoLabel,
  undoBusy = false,
  canRedo,
  redoLabel,
  redoBusy = false,
  onUndo,
  onRedo,
}: {
  canUndo: boolean
  undoLabel?: string | undefined
  undoBusy?: boolean
  canRedo: boolean
  redoLabel?: string | undefined
  redoBusy?: boolean
  onUndo: () => void
  onRedo: () => void
}) {
  const [undoOpen, setUndoOpen] = useState(false)
  const [redoOpen, setRedoOpen] = useState(false)
  const undoText = stepText('撤销', undoLabel)
  const redoText = stepText('重做', redoLabel)

  return (
    // biome-ignore lint/a11y/useSemanticElements: 一对按钮的分组，不是表单字段集
    <div role="group" aria-label="撤销与重做" className="flex items-center gap-2">
      <span
        className="inline-flex"
        onPointerEnter={() => setUndoOpen(true)}
        onPointerLeave={() => setUndoOpen(false)}
      >
        <ObjButton
          variant="secondary"
          disabled={!canUndo}
          loading={undoBusy}
          ariaLabel={undoText}
          onPress={onUndo}
          onFocus={() => setUndoOpen(true)}
          onBlur={() => setUndoOpen(false)}
        >
          <Undo2 className="size-4" strokeWidth={1.75} aria-hidden />
          {undoOpen ? undoText : '撤销'}
        </ObjButton>
      </span>
      <span
        className="inline-flex"
        onPointerEnter={() => setRedoOpen(true)}
        onPointerLeave={() => setRedoOpen(false)}
      >
        <ObjButton
          variant="secondary"
          disabled={!canRedo}
          loading={redoBusy}
          ariaLabel={redoText}
          onPress={onRedo}
          onFocus={() => setRedoOpen(true)}
          onBlur={() => setRedoOpen(false)}
        >
          <Redo2 className="size-4" strokeWidth={1.75} aria-hidden />
          {redoOpen ? redoText : '重做'}
        </ObjButton>
      </span>
    </div>
  )
}
