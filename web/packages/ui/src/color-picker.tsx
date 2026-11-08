import { Check, ChevronDown } from 'lucide-react'
import { Popover as P } from 'radix-ui'
import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from './button.tsx'
import {
  BLACK,
  contrastOf,
  darkenTo,
  hexToHsv,
  hexToRgb,
  hsvToRgb,
  normalizeHex,
  rgbToHex,
  START_COLOR,
  WHITE,
} from './lib/color.ts'
import { cx } from './lib/cx.ts'

import { controlSurface, floatingSurface, focusRing, icon } from './lib/styles.ts'

export interface ColorSwatchOption {
  value: string
  name: string
}

export interface ColorPickerProps {
  /** #RRGGBB；null = 用默认（allowNone 给出它叫什么） */
  value: string | null
  onChange: (value: string | null) => void
  /** 无障碍名称，也是面板标题 */
  label: string
  /** 允许「不设」：例如「朱砂（默认）」，swatchClassName 用 token 类给出它的颜色 */
  allowNone?: { label: string; swatchClassName: string } | undefined
  /** 取自 Logo 的推荐色 */
  suggestions?: readonly ColorSwatchOption[] | undefined
  /** 常用色 */
  presets?: readonly ColorSwatchOption[] | undefined
  /**
   * 对比度提示（WCAG）：against 是放在这个颜色上（或这个颜色放在其上）的颜色，min 是最低对比度。
   * 例如品牌色上是白字：{ against: WHITE, min: 4.5, label: '白字' }
   */
  contrast?: { against: string; min: number; label: string } | undefined
  /** 不达标时拒绝选用（只给提示与替代色） */
  enforceContrast?: boolean | undefined
  /** 最近使用存在 localStorage 的键（默认 zj.colors.recent） */
  recentKey?: string | undefined
  disabled?: boolean | undefined
  className?: string | undefined
}

const RECENT_MAX = 8
const SV_W = 240
const SV_H = 140
const HUE_H = 12

function readRecent(key: string): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(list) ? list.filter((x): x is string => !!normalizeHex(String(x))) : []
  } catch {
    return []
  }
}

function pushRecent(key: string, hex: string) {
  try {
    const next = [hex, ...readRecent(key).filter((x) => x !== hex)].slice(0, RECENT_MAX)
    globalThis.localStorage?.setItem(key, JSON.stringify(next))
    return next
  } catch {
    return [hex]
  }
}

/** 在 canvas 上画饱和度（横）× 明度（纵）面板 */
function paintSv(canvas: HTMLCanvasElement | null, hue: number) {
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  const img = ctx.createImageData(SV_W, SV_H)
  for (let y = 0; y < SV_H; y++) {
    const v = 1 - y / (SV_H - 1)
    for (let x = 0; x < SV_W; x++) {
      const [r, g, b] = hsvToRgb(hue, x / (SV_W - 1), v)
      const i = (y * SV_W + x) * 4
      img.data[i] = r
      img.data[i + 1] = g
      img.data[i + 2] = b
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
}

/** 在 canvas 上画色相条 */
function paintHue(canvas: HTMLCanvasElement | null) {
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return
  const img = ctx.createImageData(SV_W, HUE_H)
  for (let x = 0; x < SV_W; x++) {
    const [r, g, b] = hsvToRgb((x / (SV_W - 1)) * 360, 1, 1)
    for (let y = 0; y < HUE_H; y++) {
      const i = (y * SV_W + x) * 4
      img.data[i] = r
      img.data[i + 1] = g
      img.data[i + 2] = b
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
}

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n))

function Swatches({
  title,
  items,
  value,
  onPick,
}: {
  title: string
  items: readonly ColorSwatchOption[]
  value: string | null
  onPick: (hex: string) => void
}) {
  if (!items.length) return null
  return (
    <div className="flex flex-col gap-2">
      <p className="text-small text-text-secondary">{title}</p>
      <div className="flex flex-wrap gap-2">
        {items.map((s) => (
          <button
            key={`${title}-${s.value}`}
            type="button"
            title={`${s.name} ${s.value}`}
            aria-label={`${s.name} ${s.value}`}
            aria-pressed={value === s.value}
            onClick={() => onPick(s.value)}
            className={cx(
              focusRing,
              'flex size-6 items-center justify-center rounded-control border border-line-hairline',
            )}
            style={{ background: s.value }}
          >
            {value === s.value && (
              <Check
                size={12}
                strokeWidth={2}
                aria-hidden
                style={{ color: contrastOf(s.value, WHITE) >= 3 ? WHITE : BLACK }}
              />
            )}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * 无极取色：饱和度 / 明度面板 + 色相条（拖动、方向键微调）+ HEX / RGB 输入 + 取自 Logo 的推荐色 + 常用 + 最近使用 +
 * WCAG 对比度提示（不达标给同色相加深的替代色）。面板用 canvas 逐像素画，不依赖渐变样式。
 */
export function ColorPicker({
  value,
  onChange,
  label,
  allowNone,
  suggestions = [],
  presets = [],
  contrast,
  enforceContrast = false,
  recentKey = 'zj.colors.recent',
  disabled,
  className,
}: ColorPickerProps) {
  const id = useId()
  const [open, setOpen] = useState(false)
  // 正在编辑的颜色（面板里拖动时实时变，「用这个颜色」或关闭时提交）
  const [hsv, setHsv] = useState<[number, number, number]>(() =>
    hexToHsv(value ?? (suggestions[0]?.value || presets[0]?.value || START_COLOR)),
  )
  const draft = useMemo(() => rgbToHex(...hsvToRgb(...hsv)), [hsv])
  const [hexText, setHexText] = useState(draft)
  const [recent, setRecent] = useState<string[]>([])
  const sv = useRef<HTMLCanvasElement>(null)
  const hue = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!open) return
    setRecent(readRecent(recentKey))
    if (value) setHsv(hexToHsv(value))
  }, [open, value, recentKey])
  useEffect(() => setHexText(draft), [draft])
  // 打开后 canvas 才挂上：下一帧再画
  useEffect(() => {
    if (!open) return
    const raf = requestAnimationFrame(() => {
      paintSv(sv.current, hsv[0])
      paintHue(hue.current)
    })
    return () => cancelAnimationFrame(raf)
  }, [open, hsv[0]])

  const ratio = contrast ? contrastOf(draft, contrast.against) : null
  const failing = contrast && ratio !== null && ratio < contrast.min
  const fix = failing ? darkenTo(draft, contrast.against, contrast.min) : null

  const commit = (hex: string) => {
    const n = normalizeHex(hex)
    if (!n) return
    if (enforceContrast && contrast && contrastOf(n, contrast.against) < contrast.min) {
      setHsv(hexToHsv(n))
      return
    }
    setRecent(pushRecent(recentKey, n))
    onChange(n)
    setOpen(false)
  }
  const pick = (hex: string) => {
    setHsv(hexToHsv(hex))
  }

  const drag = useCallback(
    (kind: 'sv' | 'hue') => (e: PointerEvent<HTMLDivElement>) => {
      if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId)
      else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      const box = e.currentTarget.getBoundingClientRect()
      const x = clamp((e.clientX - box.left) / box.width)
      const y = clamp((e.clientY - box.top) / box.height)
      setHsv(([h, s, v]) => (kind === 'sv' ? [h, x, 1 - y] : [x * 360, s, v]))
    },
    [],
  )
  const keys = (kind: 'sv' | 'hue') => (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.01
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    }
    const move = d[e.key]
    if (!move) return
    e.preventDefault()
    setHsv(([h, s, v]) =>
      kind === 'sv'
        ? [h, clamp(s + move[0]), clamp(v + move[1])]
        : [(h + (move[0] + move[1]) * 360 + 360) % 360, s, v],
    )
  }

  const rgb = hexToRgb(draft)
  const setChannel = (i: 0 | 1 | 2, n: number) => {
    const next: [number, number, number] = [...rgb]
    next[i] = Math.round(clamp(Number.isFinite(n) ? n : 0, 0, 255))
    setHsv(hexToHsv(rgbToHex(...next)))
  }

  const triggerText = value ?? allowNone?.label ?? '未设置'
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={`${label}：${triggerText}`}
          data-testid="color-picker-trigger"
          className={cx(
            focusRing,
            controlSurface,
            'inline-flex h-(--zj-control-md) min-w-0 items-center gap-2 px-2 text-body',
            className,
          )}
        >
          <span
            aria-hidden
            className={cx(
              'size-6 shrink-0 rounded-tag border border-line-hairline',
              !value && allowNone?.swatchClassName,
            )}
            style={value ? { background: value } : undefined}
          />
          <span className={cx('min-w-0 truncate', value && 'font-mono')}>{triggerText}</span>
          <ChevronDown {...icon} aria-hidden className="shrink-0 text-text-muted" />
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          data-testid="color-picker"
          className={cx(
            floatingSurface,
            'z-(--zj-z-popover) flex w-(--zj-layout-popover) flex-col gap-4 rounded-panel p-4 outline-hidden',
          )}
        >
          <p className="text-body font-medium text-text-primary">{label}</p>
          <div className="flex flex-col gap-3">
            <div
              role="slider"
              tabIndex={0}
              aria-label="饱和度与明度"
              aria-valuetext={`饱和度 ${Math.round(hsv[1] * 100)}%，明度 ${Math.round(hsv[2] * 100)}%`}
              aria-valuenow={Math.round(hsv[1] * 100)}
              className={cx(
                focusRing,
                'relative cursor-crosshair touch-none overflow-hidden rounded-control',
              )}
              onPointerDown={drag('sv')}
              onPointerMove={drag('sv')}
              onKeyDown={keys('sv')}
              data-testid="color-sv"
            >
              <canvas ref={sv} width={SV_W} height={SV_H} className="block h-auto w-full" />
              <span
                aria-hidden
                className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-round border-2 border-surface-card outline outline-surface-inverse"
                style={{
                  left: `${hsv[1] * 100}%`,
                  top: `${(1 - hsv[2]) * 100}%`,
                  background: draft,
                }}
              />
            </div>
            <div
              role="slider"
              tabIndex={0}
              aria-label="色相"
              aria-valuemin={0}
              aria-valuemax={360}
              aria-valuenow={Math.round(hsv[0])}
              className={cx(focusRing, 'relative cursor-pointer touch-none rounded-round')}
              onPointerDown={drag('hue')}
              onPointerMove={drag('hue')}
              onKeyDown={keys('hue')}
              data-testid="color-hue"
            >
              <canvas
                ref={hue}
                width={SV_W}
                height={HUE_H}
                className="block h-3 w-full rounded-round"
              />
              <span
                aria-hidden
                className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-round border-2 border-surface-card outline outline-surface-inverse"
                style={{
                  left: `${(hsv[0] / 360) * 100}%`,
                  background: rgbToHex(...hsvToRgb(hsv[0], 1, 1)),
                }}
              />
            </div>
          </div>
          <div className="flex items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1" htmlFor={`${id}-hex`}>
              <span className="text-small text-text-secondary">HEX</span>
              <input
                id={`${id}-hex`}
                data-testid="color-hex"
                className={cx(
                  focusRing,
                  controlSurface,
                  'h-(--zj-control-md) w-full px-2 font-mono text-body',
                )}
                value={hexText}
                maxLength={7}
                onChange={(e) => {
                  const t = e.target.value.trim()
                  setHexText(t)
                  const n = normalizeHex(t)
                  if (n) setHsv(hexToHsv(n))
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit(hexText)
                }}
              />
            </label>
            {(['R', 'G', 'B'] as const).map((c, i) => (
              <label key={c} className="flex w-12 flex-col gap-1" htmlFor={`${id}-${c}`}>
                <span className="text-small text-text-secondary">{c}</span>
                <input
                  id={`${id}-${c}`}
                  type="number"
                  min={0}
                  max={255}
                  aria-label={`${c} 通道`}
                  className={cx(
                    focusRing,
                    controlSurface,
                    'h-(--zj-control-md) w-full px-1 text-center font-mono text-body tabular-nums',
                  )}
                  value={rgb[i]}
                  onChange={(e) => setChannel(i as 0 | 1 | 2, Number(e.target.value))}
                />
              </label>
            ))}
          </div>
          {contrast && ratio !== null && (
            <div
              className={cx(
                'flex flex-wrap items-center gap-x-2 gap-y-1 text-small',
                failing ? 'text-status-warning' : 'text-text-secondary',
              )}
              data-testid="color-contrast"
            >
              <span
                aria-hidden
                className="inline-flex h-6 items-center rounded-tag px-2 text-small"
                style={{ background: draft, color: contrast.against }}
              >
                {contrast.label}示例
              </span>
              <span>
                {contrast.label}对比度{' '}
                <span className="font-mono tabular-nums">{ratio.toFixed(2)}:1</span>
                {failing ? `，不到 ${contrast.min}:1，远处看不清` : '，达标'}
              </span>
              {fix && (
                <Button size="sm" variant="ghost" onClick={() => pick(fix)}>
                  改用 {fix}
                </Button>
              )}
            </div>
          )}
          <Swatches title="取自 Logo" items={suggestions} value={draft} onPick={pick} />
          <Swatches title="常用" items={presets} value={draft} onPick={pick} />
          <Swatches
            title="最近使用"
            items={recent.map((r) => ({ value: r, name: '最近使用' }))}
            value={draft}
            onPick={pick}
          />
          <div className="flex items-center justify-between gap-2 border-t border-line-hairline pt-3">
            {allowNone ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onChange(null)
                  setOpen(false)
                }}
              >
                用{allowNone.label}
              </Button>
            ) : (
              <span />
            )}
            <Button
              size="sm"
              variant="accent"
              disabled={!!(enforceContrast && failing)}
              onClick={() => commit(draft)}
              data-testid="color-apply"
            >
              用这个颜色
            </Button>
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  )
}
