/**
 * 点位编辑实时大屏预览的纯逻辑（R01）：把表单当前状态（未保存）拼成
 * 终端详情页要显示的视图模型。预览组件只渲染这个模型，因此改名称、
 * 介绍、关闭状态、内容顺序都会即时反映（不等保存）。
 */
import { mergePoiBlocks } from '@zhijing/core'

export interface PreviewMediaItem {
  id: string
  kind: 'image' | 'video'
  title: string
  url?: string
}

export interface PreviewFormState {
  name: string
  summary: string
  body: string
  status: 'active' | 'closed' | 'hidden'
  closedReason: string
  /** 内容块顺序（与 PoiBlocksBar 同一形状） */
  blocks: readonly {
    kind: 'text' | 'media' | 'audio' | 'gallery'
    mediaId?: string
    mediaIds?: string[]
  }[]
  media: readonly PreviewMediaItem[]
  hasAudio: boolean
}

export interface PreviewBlock {
  kind: 'text' | 'media' | 'audio' | 'gallery'
  /** text 块的正文（简介优先，没有简介用正文） */
  text?: string
  items: PreviewMediaItem[]
  label: string
}

export interface PoiPreviewModel {
  title: string
  closed: boolean
  closedReason: string | null
  hidden: boolean
  blocks: PreviewBlock[]
}

export function buildPreviewModel(state: PreviewFormState): PoiPreviewModel {
  const byId = new Map(state.media.map((m) => [m.id, m]))
  const text = state.summary.trim() || state.body.trim()
  // 顺序与媒体列表的合并用全仓同一套规则（@zhijing/core mergePoiBlocks，R25）：
  // 新挂媒体自动进顺序、已移除的剔除、图片归图集块
  const merged = mergePoiBlocks(state.blocks, state.media)
  const blocks: PreviewBlock[] = []
  for (const b of merged) {
    if (b.kind === 'text') {
      blocks.push({ kind: 'text', text, items: [], label: '文字介绍' })
    } else if (b.kind === 'audio') {
      if (state.hasAudio) blocks.push({ kind: 'audio', items: [], label: '讲解音频' })
    } else if (b.kind === 'gallery') {
      const items = (b.mediaIds ?? [])
        .map((id) => byId.get(id))
        .filter((m): m is PreviewMediaItem => !!m)
      if (items.length) blocks.push({ kind: 'gallery', items, label: `图集 · ${items.length} 张` })
    } else {
      const item = b.mediaId ? byId.get(b.mediaId) : undefined
      if (item)
        blocks.push({
          kind: 'media',
          items: [item],
          label: item.kind === 'video' ? `视频 · ${item.title}` : `图片 · ${item.title}`,
        })
    }
  }
  return {
    title: state.name.trim() || '（未命名点位）',
    closed: state.status === 'closed',
    closedReason: state.status === 'closed' ? state.closedReason.trim() || null : null,
    hidden: state.status === 'hidden',
    blocks,
  }
}

/** 竖/横屏的预览框尺寸（设计单位，短边 1080，与终端预览同一口径） */
export function previewFrame(orient: 'portrait' | 'landscape') {
  return orient === 'portrait' ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 }
}

/**
 * 限高模式下预览框的宽度上限（单位 vh，B13）：框保持宽高比整框缩放、不裁内容，
 * 高 = 宽 × h/w ≤ vhPercent（视口高百分比）⇒ 宽 ≤ vhPercent × w/h（vh）。
 * 组件里最终宽度取 min(100%, 本值 vh)：列宽先到顶时按列宽走，视口先到顶时按高走。
 */
export function previewBoundedWidthVh(frame: { w: number; h: number }, vhPercent: number): number {
  return Math.round(((vhPercent * frame.w) / frame.h) * 100) / 100
}

/**
 * 吸顶预览需要的 scroll-padding-top（C01）：直接按实测边算——吸顶块底边相对
 * 滚动容器顶边的位置就是它在滚动口内盖住内容的高度。不按「块高 + 负 top」
 * 推导：本布局里容器的内边距与 sticky 的负 top 正好抵消（外壳顶边与滚动口
 * 顶边齐平），推导会少算一个内边距（桌面端实测少 24px，焦点仍被盖一线）。
 * 滚动容器留出这段 padding 后，被聚焦或 scrollIntoView 的控件停在吸顶块
 * 下方。结果四舍五入到整数像素且不为负。
 */
export function stickyScrollPaddingTop(shellBottom: number, containerTop: number): number {
  return Math.max(0, Math.round(shellBottom - containerTop))
}
