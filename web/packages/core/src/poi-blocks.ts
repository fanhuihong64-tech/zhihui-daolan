/**
 * 点位内容积木块与媒体列表的自动合并（R25）：后台编辑、打包与终端共用同一套规则，纯函数、无副作用。
 *
 * 媒体在后台是 poi_media 关联（id + kind：image 图片 / video 视频；讲解音频不是 poi_media，
 * 由 audio 块单独表示）。点位存过的 blocks 可能滞后于媒体列表：
 * - 新挂的媒体不在存过的顺序里 —— 要自动进顺序；
 * - 已移除的媒体还留在顺序里 —— 是残项，要剔除；
 * - 打开编辑时按本函数合并：已存顺序保留相对次序，新媒体追加，失效项剔除。
 *
 * 合并规则：
 * 1. text / audio 各至多保留第一块（其余重复块丢弃）。
 * 2. media 块：mediaId 必须还在媒体列表里，否则剔除；同一媒体只出现一次（先到先得）。
 * 3. gallery 块：mediaIds 只保留还在列表里、且是图片的 id（图集只装图片，视频逐项走 media 块）；
 *    过滤后为空的图集块剔除；图集里的图片同样只出现一次。
 * 4. 未被任何块认领的新媒体：图片追加进已有的第一个图集块；没有图集块时新建一个图集块装下全部新图片；
 *    视频逐项新建 media 块。新块插入在 audio 块之前（没有 audio 块就加在末尾），
 *    让「文字 → 媒体/图集 → 音频」的阅读顺序不被新媒体打乱到音频之后。
 * 5. 完全没存过顺序（null / 空数组）时生成默认编排：text → 图集（全部图片，没有图片则无此块）
 *    → 视频逐项 media → audio。媒体列表为空时只剩 text + audio。
 */

export type PoiBlockKind = 'text' | 'media' | 'audio' | 'gallery'

export interface PoiBlockLike {
  kind: PoiBlockKind
  mediaId?: string | undefined
  mediaIds?: string[] | undefined
}

export interface PoiMediaLike {
  id: string
  kind: 'image' | 'video'
}

/** 默认编排：text → 图集（全部图片）→ 视频逐项 → audio */
export function defaultPoiBlocks(media: readonly PoiMediaLike[]): PoiBlockLike[] {
  const images = media.filter((m) => m.kind === 'image').map((m) => m.id)
  const videos = media.filter((m) => m.kind === 'video')
  return [
    { kind: 'text' },
    ...(images.length ? [{ kind: 'gallery' as const, mediaIds: images }] : []),
    ...videos.map((m) => ({ kind: 'media' as const, mediaId: m.id })),
    { kind: 'audio' },
  ]
}

/** 把存过的 blocks 与当前媒体列表合并成一份干净、可直接保存的顺序（规则见文件头）。 */
export function mergePoiBlocks(
  stored: readonly PoiBlockLike[] | null | undefined,
  media: readonly PoiMediaLike[],
): PoiBlockLike[] {
  if (!stored?.length) return defaultPoiBlocks(media)
  const byId = new Map(media.map((m) => [m.id, m]))
  const claimed = new Set<string>()
  const out: PoiBlockLike[] = []
  let seenText = false
  let seenAudio = false
  for (const block of stored) {
    if (block.kind === 'text') {
      if (seenText) continue
      seenText = true
      out.push({ kind: 'text' })
      continue
    }
    if (block.kind === 'audio') {
      if (seenAudio) continue
      seenAudio = true
      out.push({ kind: 'audio' })
      continue
    }
    if (block.kind === 'media') {
      const item = block.mediaId ? byId.get(block.mediaId) : undefined
      if (!item || claimed.has(item.id)) continue
      claimed.add(item.id)
      out.push({ kind: 'media', mediaId: item.id })
      continue
    }
    // gallery：只留仍存在的图片，去重（与前面块已认领的也算重复）
    const ids = (block.mediaIds ?? []).filter((id) => {
      const item = byId.get(id)
      if (item?.kind !== 'image' || claimed.has(id)) return false
      claimed.add(id)
      return true
    })
    if (ids.length) out.push({ kind: 'gallery', mediaIds: ids })
  }
  if (!seenText) out.unshift({ kind: 'text' })
  // 未认领的新媒体：图片进已有图集（没有就新建），视频逐项；都插在 audio 之前
  const fresh = media.filter((m) => !claimed.has(m.id))
  if (fresh.length) {
    const freshImages = fresh.filter((m) => m.kind === 'image').map((m) => m.id)
    const freshVideos = fresh.filter((m) => m.kind === 'video')
    const additions: PoiBlockLike[] = []
    if (freshImages.length) {
      const gallery = out.find((b) => b.kind === 'gallery')
      if (gallery) gallery.mediaIds = [...(gallery.mediaIds ?? []), ...freshImages]
      else additions.push({ kind: 'gallery', mediaIds: freshImages })
    }
    additions.push(...freshVideos.map((m) => ({ kind: 'media' as const, mediaId: m.id })))
    if (additions.length) {
      const audioAt = out.findIndex((b) => b.kind === 'audio')
      if (audioAt >= 0) out.splice(audioAt, 0, ...additions)
      else out.push(...additions)
    }
  }
  if (!seenAudio) out.push({ kind: 'audio' })
  return out
}
