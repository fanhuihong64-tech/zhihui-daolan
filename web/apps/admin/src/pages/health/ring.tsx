import type { HealthCheck } from '@zhijing/contract'

/**
 * 状态环：六项检查六段弧，段与段之间留 18° 的真空隙。
 * 通过 = 5px 实心墨弧；没通过 = 1px 极淡细弧（只提示这里缺一段，不与通过段同粗）。
 * 六项全通过 = 一个完整无缺口的圆环。纯静态，没有动画。
 */
export const HEALTH_RING_SIZE = 64
const RADIUS = 27
const GAP_DEG = 18

export interface RingSegment {
  kind: string
  passed: boolean
  d: string
}

function arcPath(startDeg: number, endDeg: number): string {
  const center = HEALTH_RING_SIZE / 2
  const polar = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180
    return [center + RADIUS * Math.cos(rad), center + RADIUS * Math.sin(rad)] as const
  }
  const [x1, y1] = polar(startDeg)
  const [x2, y2] = polar(endDeg)
  const large = endDeg - startDeg > 180 ? 1 : 0
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${RADIUS} ${RADIUS} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`
}

export function ringSegments(checks: readonly HealthCheck[]): RingSegment[] {
  const step = 360 / Math.max(checks.length, 1)
  return checks.map((check, index) => ({
    kind: check.kind,
    passed: check.count === 0,
    d: arcPath(index * step + GAP_DEG / 2, (index + 1) * step - GAP_DEG / 2),
  }))
}

export function HealthRing({
  checks,
  className,
}: {
  checks: readonly HealthCheck[]
  className?: string
}) {
  const allPassed = checks.every((check) => check.count === 0)
  return (
    <svg
      className={className ? `zj-health__ring ${className}` : 'zj-health__ring'}
      viewBox={`0 0 ${HEALTH_RING_SIZE} ${HEALTH_RING_SIZE}`}
      aria-hidden="true"
      focusable="false"
    >
      {allPassed ? (
        <circle
          className="zj-health__ring-pass"
          cx={HEALTH_RING_SIZE / 2}
          cy={HEALTH_RING_SIZE / 2}
          r={RADIUS}
          fill="none"
        />
      ) : (
        ringSegments(checks).map((segment) => (
          <path
            key={segment.kind}
            className={segment.passed ? 'zj-health__ring-pass' : 'zj-health__ring-gap'}
            d={segment.d}
            fill="none"
          />
        ))
      )}
    </svg>
  )
}
