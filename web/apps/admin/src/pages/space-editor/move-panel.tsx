import type { DeviceSlot } from '@zhijing/contract'
import { Badge, Button, cx, Field, Input, Switch } from '@zhijing/ui'
import { useEffect, useState } from 'react'
import type { Pixel } from './map-shared.ts'

/**
 * 「移动设备」模式的面板（B3-2）：
 * - 列出本空间全部设备位（含未标位置的，给「放到地图中心」）；
 * - Shift 框选 / Shift 点选多台后整体平移、旋转、左对齐、水平等距；
 * - 单台可直接改 X / Y 坐标；
 * - 方向键微调一步 = 当前缩放 1 屏幕像素（Shift ×10），与地图同一口径。
 */
export interface MovePanelProps {
  slots: readonly DeviceSlot[]
  selected: ReadonlySet<string>
  step: number
  rotateHeading: boolean
  onRotateHeading: (value: boolean) => void
  onToggle: (id: string, additive: boolean) => void
  onClear: () => void
  /** 未标位置的设备位：放到地图中心（随后即可拖） */
  onPlaceAtCenter: (id: string) => void
  /** 输入框改坐标（原图像素） */
  onSetPixel: (id: string, pixel: Pixel) => void
  onNudge: (dx: number, dy: number) => void
  onRotate: (degrees: number) => void
  onAlign: (kind: 'left' | 'gap') => void
}

export function MovePanel({
  slots,
  selected,
  step,
  rotateHeading,
  onRotateHeading,
  onToggle,
  onClear,
  onPlaceAtCenter,
  onSetPixel,
  onNudge,
  onRotate,
  onAlign,
}: MovePanelProps) {
  const placed = slots.filter((s) => s.position)
  const unplaced = slots.filter((s) => !s.position)
  const many = selected.size > 1
  return (
    <div className="flex flex-col gap-4" data-testid="move-panel">
      <div className="flex flex-col gap-1">
        <p className="text-body text-text-primary">移动设备</p>
        <p className="text-small text-text-muted">
          拖动方块改位置：单台会吸到路边；按住 Shift 框选或 Shift 点选多台，可以一起挪、一起转。
          平板长按方块 0.3 秒也能拖。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-small text-text-secondary" data-testid="move-selected-count">
          已选 <span className="font-mono tabular-nums text-text-primary">{selected.size}</span> 台
        </span>
        {selected.size > 0 && (
          <Button variant="ghost" size="sm" onClick={onClear}>
            取消选择
          </Button>
        )}
        {selected.size > 0 && (
          <span className="text-caption text-text-muted">方向键一步 {step} 像素（Shift ×10）</span>
        )}
      </div>

      {selected.size > 0 && (
        <div className="flex flex-col gap-3 rounded-card border border-line-hairline p-3">
          {selected.size === 1 && (
            <PixelBoxes slot={single(slots, selected)} onSetPixel={onSetPixel} />
          )}
          <div className="flex flex-col gap-2">
            <span className="text-small text-text-secondary">微调</span>
            <fieldset className="m-0 grid w-32 grid-cols-3 gap-1 border-0 p-0">
              <legend className="sr-only">微调位置</legend>
              <span />
              <Button
                size="sm"
                variant="secondary"
                aria-label="向上微调"
                onClick={() => onNudge(0, -step)}
              >
                ↑
              </Button>
              <span />
              <Button
                size="sm"
                variant="secondary"
                aria-label="向左微调"
                onClick={() => onNudge(-step, 0)}
              >
                ←
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label="向下微调"
                onClick={() => onNudge(0, step)}
              >
                ↓
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label="向右微调"
                onClick={() => onNudge(step, 0)}
              >
                →
              </Button>
            </fieldset>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-small text-text-secondary">整体旋转（以选中中心为轴）</span>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => onRotate(-90)}>
                −90°
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onRotate(90)}>
                +90°
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onRotate(180)}>
                180°
              </Button>
            </div>
            <Switch label="同时转朝向" checked={rotateHeading} onCheckedChange={onRotateHeading} />
          </div>
          {many && (
            <div className="flex flex-col gap-2">
              <span className="text-small text-text-secondary">对齐</span>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => onAlign('left')}>
                  左对齐
                </Button>
                <Button size="sm" variant="secondary" onClick={() => onAlign('gap')}>
                  水平等距
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">
          本空间设备位 <span className="font-mono tabular-nums">{slots.length}</span>
          {unplaced.length > 0 && (
            <>
              {' '}
              · 未标位置 <span className="font-mono tabular-nums">{unplaced.length}</span>
            </>
          )}
        </span>
        <ul className="-mx-1 flex flex-col">
          {[...placed, ...unplaced].map((slot) => (
            <li key={slot.id}>
              <div
                className={cx(
                  'flex items-center gap-2 rounded-control px-1 py-1.5',
                  selected.has(slot.id) && 'bg-surface-sunken',
                )}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left text-small text-text-primary"
                  aria-pressed={selected.has(slot.id)}
                  onClick={(e) => onToggle(slot.id, e.shiftKey || selected.size > 0)}
                >
                  {slot.name}
                </button>
                {slot.position ? (
                  <span className="shrink-0 font-mono text-caption tabular-nums text-text-muted">
                    {Math.round(slot.position.pixel.x)}, {Math.round(slot.position.pixel.y)}
                  </span>
                ) : (
                  <Badge tone="danger">未标位置</Badge>
                )}
                {!slot.position && (
                  <Button size="sm" variant="secondary" onClick={() => onPlaceAtCenter(slot.id)}>
                    放到地图中心
                  </Button>
                )}
              </div>
            </li>
          ))}
          {slots.length === 0 && (
            <li className="py-2 text-small text-text-muted">这个空间还没有设备位。</li>
          )}
        </ul>
      </div>
    </div>
  )
}

function single(slots: readonly DeviceSlot[], selected: ReadonlySet<string>) {
  const id = [...selected][0]
  return slots.find((s) => s.id === id) ?? null
}

/** 单台的 X / Y 坐标框（原图像素，回车或失焦生效） */
function PixelBoxes({
  slot,
  onSetPixel,
}: {
  slot: DeviceSlot | null
  onSetPixel: (id: string, pixel: Pixel) => void
}) {
  const [x, setX] = useState(() =>
    slot?.position ? String(Math.round(slot.position.pixel.x)) : '',
  )
  const [y, setY] = useState(() =>
    slot?.position ? String(Math.round(slot.position.pixel.y)) : '',
  )
  useEffect(() => {
    setX(slot?.position ? String(Math.round(slot.position.pixel.x)) : '')
    setY(slot?.position ? String(Math.round(slot.position.pixel.y)) : '')
  }, [slot?.id, slot?.position?.pixel.x, slot?.position?.pixel.y])

  if (!slot) return null
  const apply = () => {
    const nx = Math.round(Number(x))
    const ny = Math.round(Number(y))
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return
    if (
      slot.position &&
      nx === Math.round(slot.position.pixel.x) &&
      ny === Math.round(slot.position.pixel.y)
    )
      return
    onSetPixel(slot.id, { x: nx, y: ny })
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label="X（原图像素）">
        <Input
          aria-label="设备位 X 坐标"
          inputMode="numeric"
          value={x}
          onChange={(e) => setX(e.target.value)}
          onBlur={apply}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply()
          }}
        />
      </Field>
      <Field label="Y（原图像素）">
        <Input
          aria-label="设备位 Y 坐标"
          inputMode="numeric"
          value={y}
          onChange={(e) => setY(e.target.value)}
          onBlur={apply}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply()
          }}
        />
      </Field>
    </div>
  )
}
