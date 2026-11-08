import type { PackageFile, PackagePoiIcon } from '@zhijing/contract'

const ICON_KEY = /^ic_poi_[a-z_]+$/

/**
 * 内容包 v1.4 `pois.json` 的 icons：终端（android core/content/PoiIcons.kt）该用哪张位图，逐条照抄，两边用测试向量
 * poi-icons-v14.json 对拍。只认 rasterFile（PNG），且路径必须在清单 files 里（随整包验过哈希）、本地文件在；
 * 图标键不合法、没有位图、同一图标位重复的（以第一条为准）一律跳过 → 界面回到内置图标。
 * 返回 图标键 → 包内路径（按 icons 顺序）；present 缺省时不检查本地文件。
 */
export function iconRasterFiles(
  icons: readonly PackagePoiIcon[] | undefined,
  files: readonly Pick<PackageFile, 'path'>[],
  present?: (path: string) => boolean,
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!icons?.length) return out
  const listed = new Set(files.map((f) => f.path))
  for (const icon of icons) {
    if (!ICON_KEY.test(icon.iconKey) || icon.iconKey in out) continue
    const path = icon.rasterFile
    if (!path || !listed.has(path)) continue
    if (present && !present(path)) continue
    out[icon.iconKey] = path
  }
  return out
}
