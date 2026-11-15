import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Media } from '@zhijing/contract'
import {
  Button,
  cx,
  Dialog,
  EmptyState,
  focusRing,
  IconButton,
  Input,
  icon,
  useToast,
} from '@zhijing/ui'
import { Check, Film, ImageIcon, Maximize2, Search, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { MediaThumb } from '../../media/media-thumb.tsx'
import { MediaViewer, toViewerItem } from '../../media/media-viewer.tsx'
import { useUpload } from '../../upload/UploadTray.tsx'
import { formatDuration } from '../content/shared.tsx'
import { LoadError, RowsSkeleton, toUserMessage } from '../states.tsx'

export type PickerKind = 'image' | 'video'

/** 素材缩略图地址：图片取最小 WebP，视频取封面帧 */
export function mediaThumb(m: Pick<Media, 'thumbAssetId' | 'posterAssetId' | 'assetId' | 'kind'>) {
  if (m.thumbAssetId) return assetUrl(m.thumbAssetId)
  if (m.posterAssetId) return assetUrl(m.posterAssetId)
  return m.kind === 'image' ? assetUrl(m.assetId) : null
}

/**
 * 从项目素材库选图片 / 视频（可多选）：按类型、分类（标签）、标题搜索；也能直接上传进素材库再选。
 * 素材库与「内容 → 媒体」是同一个库，引用处在那里能看到。
 */
export function MediaPicker({
  projectId,
  open,
  onOpenChange,
  kinds,
  multiple = false,
  title,
  onPick,
}: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  kinds: readonly PickerKind[]
  multiple?: boolean
  title: string
  onPick: (items: Media[]) => void
}) {
  const [kind, setKind] = useState<PickerKind | ''>(
    kinds.length === 1 ? (kinds[0] as PickerKind) : '',
  )
  const [tag, setTag] = useState('')
  const [q, setQ] = useState('')
  const [chosen, setChosen] = useState<Media[]>([])
  const [uploading, setUploading] = useState(false)
  const [viewIdx, setViewIdx] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const qc = useQueryClient()
  const { toast } = useToast()
  const list = useQuery({
    queryKey: ['media', projectId, kind, tag, q, 'picker'],
    enabled: open,
    queryFn: () =>
      api.media.list({
        projectId,
        limit: 100,
        ...(kind ? { kind } : {}),
        ...(tag ? { tag } : {}),
        ...(q ? { q } : {}),
      }),
  })
  const items = (list.data?.items ?? []).filter((m) => kinds.includes(m.kind as PickerKind))
  const viewable = items.filter((m) => m.kind !== 'audio')
  const toggle = (m: Media) =>
    setChosen((all) =>
      all.some((x) => x.id === m.id)
        ? all.filter((x) => x.id !== m.id)
        : multiple
          ? [...all, m]
          : [m],
    )
  const { uploadFiles } = useUpload()
  // 统一走上传面板（B4-1）：上传完把类型匹配的自动选中（这里不自己循环调接口）
  const upload = async (files: FileList) => {
    setUploading(true)
    try {
      const uploaded = await uploadFiles(Array.from(files), {
        projectId,
        ...(tag ? { tags: [tag] } : {}),
      })
      const added = uploaded.filter((m) => kinds.includes(m.kind as PickerKind))
      await qc.invalidateQueries({ queryKey: ['media', projectId] })
      setChosen((all) => (multiple ? [...all, ...added] : added.slice(-1)))
      if (added.length < files.length)
        toast({
          tone: 'neutral',
          title: `有 ${files.length - added.length} 个文件类型不对，没有选上`,
        })
    } catch (error) {
      toast({ tone: 'danger', title: toUserMessage(error) })
    } finally {
      setUploading(false)
    }
  }
  const close = (o: boolean) => {
    if (!o) setChosen([])
    onOpenChange(o)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={title}
      description="从项目素材库里选；没有就直接上传，上传的文件也会留在素材库里"
      width="wide"
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)}>
            取消
          </Button>
          <Button
            variant="accent"
            disabled={!chosen.length}
            data-testid="picker-confirm"
            onClick={() => {
              onPick(chosen)
              close(false)
            }}
          >
            {multiple && chosen.length > 1 ? `选用 ${chosen.length} 个` : '选用'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="media-picker">
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1">
            <Input
              aria-label="按标题搜索"
              placeholder="按标题搜索"
              leading={<Search {...icon} aria-hidden />}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </span>
          {kinds.length > 1 && (
            // biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集
            <div className="flex gap-1" role="group" aria-label="类型">
              {(['', ...kinds] as const).map((k) => (
                <Button
                  key={k || 'all'}
                  size="sm"
                  variant={kind === k ? 'secondary' : 'ghost'}
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                >
                  {k === 'image' ? '图片' : k === 'video' ? '视频' : '全部'}
                </Button>
              ))}
            </div>
          )}
          <Button
            variant="secondary"
            loading={uploading}
            leading={<Upload {...icon} aria-hidden />}
            onClick={() => input.current?.click()}
          >
            上传
          </Button>
          <input
            ref={input}
            type="file"
            multiple={multiple}
            accept={kinds.map((k) => (k === 'image' ? 'image/*' : 'video/mp4')).join(',')}
            className="sr-only"
            data-testid="picker-upload"
            onChange={(e) => {
              if (e.target.files?.length) void upload(e.target.files)
              e.target.value = ''
            }}
          />
        </div>
        {!!list.data?.tags.length && (
          // biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="分类">
            <span className="mr-1 text-small text-text-muted">分类</span>
            {list.data.tags.map((t) => (
              <Button
                key={t.tag}
                size="sm"
                variant={tag === t.tag ? 'secondary' : 'ghost'}
                aria-pressed={tag === t.tag}
                onClick={() => setTag(tag === t.tag ? '' : t.tag)}
              >
                {t.tag}
                <span className="font-mono text-text-muted tabular-nums">{t.count}</span>
              </Button>
            ))}
          </div>
        )}
        {list.error ? (
          <LoadError error={list.error} onRetry={() => void list.refetch()} />
        ) : list.isLoading ? (
          <RowsSkeleton rows={3} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<ImageIcon {...icon} aria-hidden />}
            title={q || tag ? '没有符合条件的素材' : '素材库还是空的'}
            description="点「上传」把图片或视频放进素材库"
          />
        ) : (
          <ul className="grid max-h-(--zj-layout-popover) grid-cols-3 gap-2 overflow-y-auto tablet:grid-cols-4">
            {items.map((m) => {
              const on = chosen.some((x) => x.id === m.id)
              const thumb = mediaThumb(m)
              return (
                <li key={m.id} className="relative">
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={`${m.title}（${m.kind === 'video' ? '视频' : '图片'}）`}
                    onClick={() => toggle(m)}
                    className={cx(
                      focusRing,
                      'relative flex w-full flex-col gap-1 rounded-control border p-1 text-left transition-colors',
                      on
                        ? 'border-surface-inverse bg-surface-raised'
                        : 'border-line-hairline hover:bg-surface-raised',
                    )}
                  >
                    <span className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-tag bg-surface-page">
                      {thumb ? (
                        <MediaThumb
                          media={m}
                          ratio="16/9"
                          alt={m.title}
                          label="缩略图"
                          className="w-full rounded-none border-0"
                          imgClassName="p-1"
                        />
                      ) : (
                        <Film {...icon} aria-hidden className="text-text-muted" />
                      )}
                    </span>
                    <span className="truncate px-1 text-small text-text-primary">{m.title}</span>
                    {m.kind === 'video' && (
                      <span className="px-1 font-mono text-caption text-text-muted tabular-nums">
                        视频 {formatDuration(m.durationMs)}
                      </span>
                    )}
                    {on && (
                      <span className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-round bg-surface-inverse text-text-inverse">
                        <Check size={14} strokeWidth={2} aria-hidden />
                      </span>
                    )}
                  </button>
                  <IconButton
                    size="sm"
                    label={`查看大图：${m.title}`}
                    className="absolute top-1 left-1 bg-surface-card/90"
                    onClick={() => setViewIdx(viewable.findIndex((x) => x.id === m.id))}
                  >
                    <Maximize2 size={14} strokeWidth={1.5} aria-hidden />
                  </IconButton>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <MediaViewer
        open={viewIdx !== null}
        items={viewable.map(toViewerItem)}
        index={viewIdx ?? 0}
        onIndexChange={setViewIdx}
        onClose={() => setViewIdx(null)}
        label="素材"
      />
    </Dialog>
  )
}
