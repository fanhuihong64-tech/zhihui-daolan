/**
 * 点位重复与过近检测（规则版，M2 实施计划 §7）。不依赖模型，后台编辑器与服务端共用。
 * 阈值为初始值，用真实项目校准后再调。
 */

export interface PoiLike {
  id: string
  name: string
  aliases?: readonly string[]
  x: number
  y: number
  displayLevel?: 'far' | 'mid' | 'near'
}

const SUFFIXES = ['景区', '景点', '旅游区', '游览区']

/** 名称规范化：全角转半角、去空白与标点、小写、去「景区 / 景点」类后缀 */
export function normalizePoiName(name: string): string {
  let s = name.normalize('NFKC').toLowerCase()
  s = s.replace(/[\s\p{P}\p{S}]+/gu, '')
  for (const suffix of SUFFIXES)
    if (s.length > suffix.length + 1 && s.endsWith(suffix)) s = s.slice(0, -suffix.length)
  return s
}

export interface PoiConflicts {
  duplicates: { poiId: string; name: string; reason: 'same_name' | 'alias' }[]
  tooClose: { poiId: string; name: string; distancePx: number }[]
}

/**
 * 过近阈值（原图像素）：终端远档标记碰撞直径约 72 终端单位；按底图长边的 1.2% 折算，下限 24 像素。
 * 例：3840 宽的底图约 46 像素。
 */
export function nearThresholdPx(width: number, height: number) {
  return Math.max(24, Math.round(Math.max(width, height) * 0.012))
}

/**
 * 候选点位与已有点位比较：
 * - 重复：规范化后同名，或与对方别名相同；
 * - 过近：像素距离小于阈值，且两者在同一可见档（远处会互相压住）。
 */
export function findPoiConflicts(
  candidate: Omit<PoiLike, 'id'> & { id?: string },
  existing: readonly PoiLike[],
  options: { nearPx: number },
): PoiConflicts {
  const key = normalizePoiName(candidate.name)
  const candidateAliases = new Set((candidate.aliases ?? []).map(normalizePoiName).filter(Boolean))
  const out: PoiConflicts = { duplicates: [], tooClose: [] }
  for (const p of existing) {
    if (p.id === candidate.id) continue
    const other = normalizePoiName(p.name)
    if (key && other === key)
      out.duplicates.push({ poiId: p.id, name: p.name, reason: 'same_name' })
    else if (
      key &&
      ((p.aliases ?? []).some((a) => normalizePoiName(a) === key) || candidateAliases.has(other))
    )
      out.duplicates.push({ poiId: p.id, name: p.name, reason: 'alias' })
    const distance = Math.hypot(p.x - candidate.x, p.y - candidate.y)
    const sameLevel = (p.displayLevel ?? 'far') === (candidate.displayLevel ?? 'far')
    if (distance < options.nearPx && sameLevel)
      out.tooClose.push({ poiId: p.id, name: p.name, distancePx: Math.round(distance) })
  }
  out.tooClose.sort((a, b) => a.distancePx - b.distancePx)
  return out
}
