/**
 * 空间页里「分类」「介绍」的纯规则（t3g）：
 * - 点位可以多分类：typeIds 为准，旧数据只有 typeId 时按它算；
 * - 删分类：空分类直接删；有点位时只问「唯一分类就是它」的那些点位怎么处理；
 * - 新建分类即时同步：建好就写进同一份查询缓存（点位编辑的分类下拉、列表筛选、大屏预览都读它）；
 * - 介绍只有一个框：旧数据的正文 / 简介 / 讲解稿合成一段给人看，保存时才写回。
 */
import type { QueryClient } from '@tanstack/react-query'
import type { Poi, PoiType } from '@zhijing/contract'
import { keys } from '../../api/queries.ts'

/** 点位属于哪些分类（去重、保持顺序；旧数据只有 typeId） */
export function typeIdsOf(poi: Pick<Poi, 'typeId'> & { typeIds?: readonly string[] }): string[] {
  const list = poi.typeIds?.length ? [...poi.typeIds] : poi.typeId ? [poi.typeId] : []
  return [...new Set(list)]
}

/** 这个分类下的点位 */
export function poisInType<T extends Pick<Poi, 'typeId'> & { typeIds?: readonly string[] }>(
  pois: readonly T[],
  typeId: string,
): T[] {
  return pois.filter((p) => typeIdsOf(p).includes(typeId))
}

/** 删分类时要问的点位：它们只属于这一个分类（同时属于别的分类的只摘掉这条，不用问） */
export function onlyInType<T extends Pick<Poi, 'typeId'> & { typeIds?: readonly string[] }>(
  pois: readonly T[],
  typeId: string,
): T[] {
  return pois.filter((p) => {
    const ids = typeIdsOf(p)
    return ids.length === 1 && ids[0] === typeId
  })
}

/** 删分类要不要先问：没有「唯一分类是它」的点位就直接删 */
export function deleteNeedsAsk(pois: readonly Poi[], typeId: string): boolean {
  return onlyInType(pois, typeId).length > 0
}

/** 把新建的分类按排序插进列表（同 id 的替换） */
export function withType(list: readonly PoiType[] | undefined, type: PoiType): PoiType[] {
  const next = (list ?? []).filter((t) => t.id !== type.id)
  next.push(type)
  return next.sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id))
}

/**
 * 新建分类后立刻写进缓存：同一份 keys.poiTypes(projectId)，编辑面板的分类下拉、
 * 列表上方的分类筛选、大屏预览的分类名都订阅它——不等后台刷新就出现；再触发一次后台刷新对账。
 */
export function addTypeToCache(qc: QueryClient, projectId: string, type: PoiType): void {
  qc.setQueryData<PoiType[]>(keys.poiTypes(projectId), (old) => withType(old, type))
  void qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) })
}

/** 删掉的分类从缓存里拿掉，点位里对它的引用也一并去掉 */
export function removeTypeFromCache(qc: QueryClient, projectId: string, typeId: string): void {
  qc.setQueryData<PoiType[]>(keys.poiTypes(projectId), (old) =>
    (old ?? []).filter((t) => t.id !== typeId),
  )
}

/** 名称或别名搜索：不区分大小写；别名里有自动生成的全拼与首字母，所以拼音也能搜 */
export function matchPoi(poi: Pick<Poi, 'name' | 'aliases'>, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (poi.name.zh.toLowerCase().includes(q)) return true
  if (poi.name.en?.toLowerCase().includes(q)) return true
  return poi.aliases.some((a) => a.toLowerCase().includes(q))
}

/**
 * 一个介绍框里放什么：以正文 / 简介 / 讲解稿里最长的为底，其余不重复的内容另起一段接在后面
 * （与旧数据里三段各写各的兼容，谁也不丢）。
 */
export function mergeIntro(text: {
  body?: string | null
  summary?: string | null
  script?: string | null
}): string {
  const parts = [text.body, text.summary, text.script].map((x) => (x ?? '').trim())
  const base = [...parts].sort((a, b) => b.length - a.length)[0] ?? ''
  let merged = base
  for (const p of parts) if (p && !merged.includes(p)) merged = `${merged}\n\n${p}`
  return merged
}

/** 保存时要不要写回这个语种：框里的字和合成前的不一样，或旧数据还分着三段 */
export function introChanged(
  draft: string,
  saved: { body?: string | null; summary?: string | null; script?: string | null } | undefined,
): boolean {
  return draft.trim() !== mergeIntro(saved ?? {}).trim()
}
