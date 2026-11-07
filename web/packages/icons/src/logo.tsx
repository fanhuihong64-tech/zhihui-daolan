import type { ReactNode, SVGProps } from 'react'
import { INLINE, LOCKUP, MARK, WORDMARK_EN, WORDMARK_ZH } from './paths.ts'

/**
 * 颜色全部取 CSS 变量（@zhijing/tokens）：印面 --zj-brand-seal，小径 --zj-brand-on-seal，
 * 字标 --zj-text-primary / --zj-text-muted，浅深主题自动切换。tone="mono" 时印面用墨色（--zj-text-primary），
 * 小径用 --zj-surface-card，适合单色场景。
 */
export type LogoTone = 'brand' | 'mono'

type SvgProps = Omit<SVGProps<SVGSVGElement>, 'viewBox' | 'children'>

interface BaseProps extends SvgProps {
  tone?: LogoTone
  /** 无障碍名称；作为装饰（旁边已有文字）时传 null */
  title?: string | null
}

const sealFill = (tone: LogoTone) =>
  tone === 'mono' ? 'var(--zj-text-primary)' : 'var(--zj-brand-seal)'
const trailColor = (tone: LogoTone) =>
  tone === 'mono' ? 'var(--zj-surface-card)' : 'var(--zj-brand-on-seal)'

function Seal({ tone }: { tone: LogoTone }) {
  return (
    <>
      <rect width={MARK.size} height={MARK.size} rx={MARK.radius} fill={sealFill(tone)} />
      <path
        d={MARK.trail}
        fill="none"
        stroke={trailColor(tone)}
        strokeWidth={MARK.strokeWidth}
        strokeLinejoin="miter"
        strokeLinecap="butt"
      />
      <circle cx={MARK.dot.cx} cy={MARK.dot.cy} r={MARK.dot.r} fill={trailColor(tone)} />
    </>
  )
}

/** 根节点：有名称时 role="img" + <title>；作装饰时 aria-hidden */
function Root({
  label,
  viewBox,
  kind,
  children,
  ...rest
}: SvgProps & { label: string | null; viewBox: string; kind: string; children: ReactNode }) {
  if (label === null) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={viewBox}
        data-logo={kind}
        aria-hidden="true"
        focusable="false"
        {...rest}
      >
        {children}
      </svg>
    )
  }
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      data-logo={kind}
      role="img"
      aria-label={label}
      {...rest}
    >
      <title>{label}</title>
      {children}
    </svg>
  )
}

/** 图形标「径印」：最小 16px */
export function LogoMark({ tone = 'brand', title, ...rest }: BaseProps) {
  return (
    <Root
      label={title === undefined ? '知径' : title}
      viewBox={`0 0 ${MARK.size} ${MARK.size}`}
      kind="mark"
      {...rest}
    >
      <Seal tone={tone} />
    </Root>
  )
}

export interface LogoProps extends BaseProps {
  /** lockup：印 + 两行字（知径 / Zhijing），最小宽 96px；inline：印 + 一行「知径」，侧栏用 */
  variant?: 'lockup' | 'inline'
}

/** 组合标：图形标 + 字标 */
export function Logo({ variant = 'lockup', tone = 'brand', title, ...rest }: LogoProps) {
  const box = variant === 'lockup' ? LOCKUP : INLINE
  return (
    <Root
      label={title === undefined ? '知径 Zhijing' : title}
      viewBox={`0 0 ${box.width} ${box.height}`}
      kind={variant}
      {...rest}
    >
      <Seal tone={tone} />
      {variant === 'lockup' ? (
        <>
          <path d={WORDMARK_ZH} fill="var(--zj-text-primary)" />
          <path d={WORDMARK_EN} fill="var(--zj-text-muted)" />
        </>
      ) : (
        <path d={WORDMARK_ZH} fill="var(--zj-text-primary)" transform={INLINE.wordmarkTransform} />
      )}
    </Root>
  )
}
