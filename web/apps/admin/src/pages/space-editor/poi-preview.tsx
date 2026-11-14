import { useQuery } from '@tanstack/react-query'
import type { Poi } from '@zhijing/contract'
import { cx } from '@zhijing/ui'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { useState } from 'react'
import { api, thumbUrl } from '../../api/client.ts'
import { MediaThumb } from '../../media/media-thumb.tsx'
import { usePoiContent } from './narration-panel.tsx'
import { buildPreviewModel, previewBoundedWidthVh, previewFrame } from './preview-model.ts'

/** 编辑中的实时草稿（各页签把当前输入顶上来，不等保存） */
export interface LiveDraft {
  name?: string
  summary?: string
  body?: string
  status?: Poi['status']
  closedReason?: string
  blocks?: NonNullable<Poi['blocks']>
}

/** 限高模式的折叠状态记忆键（B13）：折叠/展开跨点位、跨会话保持 */
const PREVIEW_COLLAPSED_KEY = 'zj:poi-preview:collapsed'

function readPreviewCollapsed(): boolean {
  try {
    return localStorage.getItem(PREVIEW_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function writePreviewCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(PREVIEW_COLLAPSED_KEY, collapsed ? '1' : '0')
  } catch {
    // 隐私模式等存不下时只影响记忆，不影响当下折叠
  }
}

/**
 * 大屏实时预览（R01）：照终端详情页的版式（标题、关闭变灰、图集/视频、
 * 文字、讲解音频的顺序）渲染当前表单状态。数据 = 已保存的内容与媒体
 * 打底 + 各页签顶上来的未保存草稿覆盖；改名称/介绍/关闭状态/内容顺序即时刷新。
 * 说明：设备预览页的 TerminalScreen 吃的是已发布内容包（GuideModel），
 * 未保存草稿没有内容包可吃，这里按同一版式与令牌色自绘详情卡。
 * bounded（B13，编辑列/宽屏用）：预览框限高为视口约 40%（整框等比缩放、
 * 不裁内容），可一键折叠/展开并记住状态；390 的「预览」页签不传 bounded，
 * 保持整页预览不变。
 */
export function PoiLivePreview({
  poi,
  live,
  bounded = false,
}: {
  poi: Poi
  live: LiveDraft
  bounded?: boolean
}) {
  const [orient, setOrient] = useState<'portrait' | 'landscape'>('portrait')
  const [collapsed, setCollapsed] = useState<boolean>(readPreviewCollapsed)
  const media = useQuery({
    queryKey: ['poi', 'media', poi.id],
    queryFn: () => api.media.ofPoi({ poiId: poi.id }),
  })
  const content = usePoiContent(poi.id)
  const defLang = content.data?.languages.find((l) => l.isDefault)?.lang
  const cell = defLang ? content.data?.row.cells[defLang] : undefined
  const items = media.data?.items ?? []
  const model = buildPreviewModel({
    name: live.name ?? poi.name.zh,
    summary: live.summary ?? cell?.text?.summary ?? '',
    body: live.body ?? cell?.text?.body ?? '',
    status: live.status ?? poi.status,
    closedReason: live.closedReason ?? poi.closedReason?.zh ?? '',
    blocks: (live.blocks ?? poi.blocks ?? []) as never,
    media: items
      .filter((m) => m.kind === 'image' || m.kind === 'video')
      .map((m) => ({
        id: m.id,
        kind: m.kind as 'image' | 'video',
        title: m.title,
        url: thumbUrl(m.assetId, 480),
      })),
    hasAudio: cell?.audio.status === 'ready' || cell?.audio.status === 'locked',
  })
  const frame = previewFrame(orient)
  const showFrame = !(bounded && collapsed)
  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      writePreviewCollapsed(!prev)
      return !prev
    })
  }
  return (
    <div className="flex flex-col gap-2" data-testid="poi-live-preview">
      <div className="flex items-center justify-between gap-2">
        <span className="text-small text-text-secondary">大屏预览（未保存也会刷新）</span>
        <span className="flex items-center gap-1">
          {/* biome-ignore lint/a11y/useSemanticElements: 一组方向切换按钮，不是表单字段集 */}
          <span className="flex gap-1" role="group" aria-label="预览方向">
            {(
              [
                ['portrait', '竖屏'],
                ['landscape', '横屏'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={orient === value}
                onClick={() => setOrient(value)}
                className={cx(
                  'rounded-control border px-2 py-1 text-caption transition-colors',
                  orient === value
                    ? 'border-accent-secondary text-text-primary'
                    : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
                )}
              >
                {label}
              </button>
            ))}
          </span>
          {bounded && (
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={toggleCollapsed}
              className="flex items-center gap-1 rounded-control border border-line-hairline px-2 py-1 text-caption text-text-secondary transition-colors hover:bg-surface-hover"
            >
              {collapsed ? (
                <ChevronDown className="size-4" aria-hidden />
              ) : (
                <ChevronUp className="size-4" aria-hidden />
              )}
              {collapsed ? '展开' : '折叠'}
            </button>
          )}
        </span>
      </div>
      {showFrame && (
        <div
          className="overflow-hidden rounded-card border border-line-hairline bg-surface-card"
          style={{
            aspectRatio: `${frame.w} / ${frame.h}`,
            width: bounded ? `min(100%, ${previewBoundedWidthVh(frame, 40)}vh)` : '100%',
            ...(bounded ? { marginInline: 'auto' } : {}),
          }}
          data-orient={orient}
        >
          <div
            className={cx(
              'flex h-full flex-col gap-2 overflow-auto p-3',
              model.closed && 'opacity-60',
            )}
          >
            <p
              className={cx(
                'text-body-large font-medium',
                model.closed ? 'text-text-muted' : 'text-text-primary',
              )}
              data-testid="poi-preview-title"
            >
              {model.title}
            </p>
            {model.closed && (
              <p className="text-small text-text-secondary" data-testid="poi-preview-closed">
                临时关闭{model.closedReason ? ` · ${model.closedReason}` : ''}
              </p>
            )}
            {model.hidden && <p className="text-small text-text-muted">不显示（终端上看不到）</p>}
            {model.blocks.map((b, i) => (
              <div key={`${b.kind}-${i}`} className="flex flex-col gap-1">
                {b.kind === 'text' && b.text ? (
                  <p className="text-small text-text-primary" data-testid="poi-preview-text">
                    {b.text}
                  </p>
                ) : b.kind === 'audio' ? (
                  <p className="text-small text-text-secondary">讲解音频</p>
                ) : b.items.length ? (
                  <div className="flex flex-wrap gap-1">
                    {b.items.map((m) =>
                      m.url ? (
                        <MediaThumb
                          key={m.id}
                          src={m.url}
                          ratio="1/1"
                          alt={m.title}
                          label="图片"
                          className="size-16"
                          imgClassName="p-1"
                        />
                      ) : (
                        <span key={m.id} className="text-small text-text-secondary">
                          {m.title}
                        </span>
                      ),
                    )}
                  </div>
                ) : null}
              </div>
            ))}
            {!model.blocks.some((b) => b.kind === 'text' && b.text) && (
              <p className="text-small text-text-muted">还没有介绍文字</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
