import { cx } from '@zhijing/ui'

export type MarkerKind = 'poi' | 'poi-minor' | 'selected' | 'you-are-here' | 'device'

/**
 * 地图标记（组件层 mapMarker.*）：
 * - 点位：墨点 + 卡片色描边；拥挤时缩成浅色小点
 * - 选中：石青点 + 藤黄光圈（实色半透明圈，不是发光）
 * - 您在这里：朱砂点 + 朱砂细圈，一屏只有一个
 * - 设备：墨色圆角方块，和点位一眼分开
 * 24 × 24 画布，点击区由外层按钮给足 24px；颜色全走 token，浅深主题自动跟随。
 */
export function MapMarker({ kind, className }: { kind: MarkerKind; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      data-marker={kind}
      className={cx('size-6 overflow-visible', className)}
    >
      {kind === 'poi' && (
        <circle
          cx={12}
          cy={12}
          r={4}
          strokeWidth={1.5}
          className="fill-(--zj-map-marker-default-fill) stroke-(--zj-map-marker-default-ring) transition-colors group-hover:fill-(--zj-map-marker-selected-fill)"
        />
      )}
      {kind === 'poi-minor' && (
        <circle
          cx={12}
          cy={12}
          r={2}
          fillOpacity={0.45}
          className="fill-(--zj-map-marker-default-fill) transition-colors group-hover:fill-(--zj-map-marker-selected-fill)"
        />
      )}
      {kind === 'selected' && (
        <>
          <circle cx={12} cy={12} r={10} className="fill-(--zj-map-marker-selected-halo)" />
          <circle
            cx={12}
            cy={12}
            r={5}
            strokeWidth={1.5}
            className="fill-(--zj-map-marker-selected-fill) stroke-(--zj-map-marker-selected-ring)"
          />
        </>
      )}
      {kind === 'you-are-here' && (
        <>
          <circle
            cx={12}
            cy={12}
            r={10}
            strokeWidth={1.5}
            strokeOpacity={0.4}
            className="fill-none stroke-(--zj-map-marker-you-are-here-fill)"
          />
          <circle
            cx={12}
            cy={12}
            r={5.5}
            strokeWidth={2}
            className="fill-(--zj-map-marker-you-are-here-fill) stroke-(--zj-map-marker-you-are-here-ring)"
          />
        </>
      )}
      {kind === 'device' && (
        <rect
          x={6.5}
          y={6.5}
          width={11}
          height={11}
          rx={2.5}
          strokeWidth={1.5}
          className="fill-(--zj-map-marker-device-fill) stroke-(--zj-map-marker-device-ring)"
        />
      )}
    </svg>
  )
}
