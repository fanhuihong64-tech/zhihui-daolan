import type { PoiIconKey } from '@zhijing/contract'
import { cx } from '@zhijing/ui'
import { createContext, useContext } from 'react'
import { POI_ICON_SVG, tintSvg } from './markers.ts'

/** 项目换过的图标：图标键 → 图片地址。空间编辑器顶层提供，图标格、列表、地图都读它 */
export const IconOverridesContext = createContext<Partial<Record<PoiIconKey, string>>>({})

/**
 * 一枚点位图标。项目换过的按轮廓染成当前文字色（CSS 遮罩），和内置图标、地图上的画法一致；
 * 没换的用内置墨白线性图标（仓库里的 SVG，不是用户输入）。
 */
export function IconGlyph({
  name,
  className,
  builtin,
}: {
  name: PoiIconKey
  className?: string
  /** 强制显示内置图标（图标管理里对照用） */
  builtin?: boolean
}) {
  const overrides = useContext(IconOverridesContext)
  const url = builtin ? undefined : overrides[name]
  if (url)
    return (
      <span
        aria-hidden
        data-custom-icon={name}
        className={cx('inline-flex size-6 shrink-0 bg-current', className)}
        style={{
          maskImage: `url("${url}")`,
          WebkitMaskImage: `url("${url}")`,
          maskSize: 'contain',
          WebkitMaskSize: 'contain',
          maskRepeat: 'no-repeat',
          WebkitMaskRepeat: 'no-repeat',
          maskPosition: 'center',
          WebkitMaskPosition: 'center',
        }}
      />
    )
  return (
    <span
      aria-hidden
      className={cx('inline-flex size-6 shrink-0 [&>svg]:size-full', className)}
      // 图标集 SVG 来自仓库（docs/assets/terminal-icons 同源），不是用户输入
      dangerouslySetInnerHTML={{ __html: tintSvg(POI_ICON_SVG[name] ?? '', 'currentColor') }}
    />
  )
}
