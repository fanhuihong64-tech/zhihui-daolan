import type { PoiIconKey, ProjectPoiIcon } from '@zhijing/contract'
import { assetUrl } from '../../api/client.ts'

/** 项目换过的图标 → 地图与图标格用的地址 */
export function iconOverridesOf(items: readonly ProjectPoiIcon[] | undefined) {
  const out: Partial<Record<PoiIconKey, string>> = {}
  for (const i of items ?? []) out[i.iconKey] = assetUrl(i.asset.assetId)
  return out
}
