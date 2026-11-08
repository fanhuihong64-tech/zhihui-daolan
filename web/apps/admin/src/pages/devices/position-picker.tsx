import type { Space } from '@zhijing/contract'
import { cx, focusRing, icon } from '@zhijing/ui'
import { Navigation2 } from 'lucide-react'
import { type KeyboardEvent, type MouseEvent, useRef } from 'react'
import { thumbUrl } from '../../api/client.ts'
import { Thumb } from '../thumb.tsx'

export interface PixelPoint {
  x: number
  y: number
}

/**
 * 在空间底图上点选终端位置：终端地图上的「您在这里」就标在这个点，箭头是屏幕正对的方向
 * （地图不自动转正，朝向由后台设定）。方向键可微调位置，便于键盘操作。
 */
export function PositionPicker({
  space,
  value,
  heading,
  onChange,
}: {
  space: Space
  value: PixelPoint | null
  heading: number | null
  onChange: (p: PixelPoint) => void
}) {
  const box = useRef<HTMLButtonElement>(null)
  const basemap = space.basemap
  if (!basemap) return null
  const { width, height } = basemap

  const pick = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * width
    const y = ((e.clientY - r.top) / r.height) * height
    onChange({ x: Math.round(x), y: Math.round(y) })
  }
  const nudge = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = (e.shiftKey ? 0.05 : 0.01) * Math.max(width, height)
    const p = value ?? { x: width / 2, y: height / 2 }
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }
    const delta = d[e.key]
    if (!delta) return
    e.preventDefault()
    onChange({
      x: Math.round(Math.min(width, Math.max(0, p.x + delta[0]))),
      y: Math.round(Math.min(height, Math.max(0, p.y + delta[1]))),
    })
  }

  return (
    <button
      ref={box}
      type="button"
      onClick={pick}
      onKeyDown={nudge}
      aria-label={
        value
          ? `终端位置：底图 ${value.x}, ${value.y}。点击底图改位置，方向键微调`
          : '在底图上点选终端位置'
      }
      className={cx(
        'relative block w-full cursor-crosshair overflow-hidden rounded-control border border-line-hairline bg-surface-page',
        focusRing,
      )}
      style={{ aspectRatio: `${width} / ${height}` }}
    >
      <Thumb
        src={thumbUrl(basemap.assetId, 1600)}
        width={width}
        height={height}
        fit="contain"
        label="底图缩略图"
        className="absolute inset-0 select-none"
        imgClassName="pointer-events-none"
      />
      {value && (
        <span
          className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
          style={{ left: `${(value.x / width) * 100}%`, top: `${(value.y / height) * 100}%` }}
        >
          <span className="relative flex size-8 items-center justify-center rounded-round bg-map-you-are-here text-accent-on-fill shadow-sm ring-2 ring-surface-card">
            {heading === null ? (
              <span className="size-2 rounded-round bg-surface-card" />
            ) : (
              <Navigation2
                {...icon}
                aria-hidden
                className="fill-current"
                style={{ transform: `rotate(${heading}deg)` }}
              />
            )}
          </span>
          <span className="mt-1 rounded-tag bg-surface-card px-2 py-1 text-caption whitespace-nowrap text-accent-primary shadow-sm">
            您在这里
          </span>
        </span>
      )}
    </button>
  )
}

export const HEADING_OPTIONS = [
  { value: 'none', label: '不设定（地图正北朝上）' },
  { value: '0', label: '正北' },
  { value: '45', label: '东北' },
  { value: '90', label: '正东' },
  { value: '135', label: '东南' },
  { value: '180', label: '正南' },
  { value: '225', label: '西南' },
  { value: '270', label: '正西' },
  { value: '315', label: '西北' },
]
