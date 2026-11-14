import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Media } from '@zhijing/contract'
import { Button, cx, EmptyState, focusRing, Input, icon, Sheet, useToast } from '@zhijing/ui'
import { FileAudio, Film, ImageIcon, Search, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { MediaThumb } from '../../media/media-thumb.tsx'
import { MediaViewer, toViewerItem } from '../../media/media-viewer.tsx'
import { useUpload } from '../../upload/UploadTray.tsx'
import { LoadError, RowsSkeleton, toUserMessage } from '../states.tsx'
import { formatBytes, formatDuration } from './shared.tsx'

const KINDS = [
  { value: '', label: '全部' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
] as const

function KindIcon({ kind }: { kind: Media['kind'] }) {
  if (kind === 'video') return <Film {...icon} aria-hidden />
  if (kind === 'audio') return <FileAudio {...icon} aria-hidden />
  return <ImageIcon {...icon} aria-hidden />
}

/** 媒体库：上传、按类型 / 标签 / 标题筛选、缩略图网格；详情里看引用处、改标签、替换文件 */
export function MediaLibraryView({ projectId }: { projectId: string }) {
  const [kind, setKind] = useState<'' | Media['kind']>('')
  const [tag, setTag] = useState('')
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const qc = useQueryClient()
  const list = useQuery({
    queryKey: ['media', projectId, kind, tag, q],
    queryFn: () =>
      api.media.list({
        projectId,
        limit: 100,
        ...(kind ? { kind } : {}),
        ...(tag ? { tag } : {}),
        ...(q ? { q } : {}),
      }),
    // 缩略图在后台生成时每 3 秒对一次（实时通道 media.asset.derived 也会推；断线时靠这里兜底）
    refetchInterval: (query) =>
      query.state.data?.items.some(
        (m) => m.derive?.status === 'pending' || m.derive?.status === 'running',
      )
        ? 3000
        : false,
  })
  // 音频不进查看器：切换只在这一组图片与视频里走
  const viewable = (list.data?.items ?? []).filter((m) => m.kind !== 'audio')
  const { uploadFiles } = useUpload()
  const [uploading, setUploading] = useState(false)
  // 统一走上传面板（B4-1）：浏览器先压缩、算哈希秒传、8MB 分片带进度；这里只管传完刷新列表
  const upload = async (files: File[]) => {
    if (!files.length) return
    setUploading(true)
    try {
      const media = await uploadFiles(files, { projectId })
      await qc.invalidateQueries({ queryKey: ['media', projectId] })
      if (media.length)
        toast({
          title: `已上传 ${media.length} 个文件`,
          description: '缩略图在后台生成，卡片会自己刷新',
        })
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ''
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {/* biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集 */}
        <div className="flex gap-1" role="group" aria-label="类型">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              aria-pressed={kind === k.value}
              onClick={() => setKind(k.value)}
              className={cx(
                focusRing,
                'h-(--zj-control-sm) rounded-control border px-3 text-small transition-colors',
                kind === k.value
                  ? 'border-text-primary bg-surface-inverse text-text-inverse'
                  : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
        <div className="relative w-full tablet:w-(--zj-layout-tooltip)">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-muted"
            aria-hidden
          />
          <Input
            aria-label="按标题搜索"
            placeholder="搜索标题"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-8"
          />
        </div>
        <Button
          className="tablet:ml-auto"
          leading={<Upload className="size-4" aria-hidden />}
          loading={uploading}
          onClick={() => input.current?.click()}
        >
          上传
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          data-testid="media-upload-input"
          accept="image/*,video/*,audio/*"
          className="sr-only"
          onChange={(e) => void upload([...(e.target.files ?? [])])}
        />
      </div>
      {list.data && list.data.tags.length > 0 && (
        // biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集
        <div className="flex flex-wrap gap-2" role="group" aria-label="标签">
          {list.data.tags.map((t) => (
            <button
              key={t.tag}
              type="button"
              aria-pressed={tag === t.tag}
              onClick={() => setTag(tag === t.tag ? '' : t.tag)}
              className={cx(
                focusRing,
                'rounded-control px-2 py-1 text-small',
                tag === t.tag
                  ? 'bg-surface-inverse text-text-inverse'
                  : 'bg-surface-raised text-text-secondary hover:bg-surface-hover',
              )}
            >
              {t.tag} <span className="font-mono text-caption opacity-70">{t.count}</span>
            </button>
          ))}
        </div>
      )}
      {list.isPending ? (
        <RowsSkeleton rows={4} />
      ) : list.isError ? (
        <LoadError error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data.items.length ? (
        <EmptyState
          icon={<ImageIcon {...icon} aria-hidden />}
          title="媒体库是空的"
          description="上传点位照片、讲解视频或真人录音；图片会自动生成多尺寸缩略图"
          action={<Button onClick={() => input.current?.click()}>上传</Button>}
        />
      ) : (
        <ul
          className="grid grid-cols-2 gap-3 tablet:grid-cols-4 desktop:grid-cols-6"
          aria-label="媒体"
        >
          {list.data.items.map((m) => (
            <li key={m.id} className="flex flex-col gap-2">
              {m.kind === 'audio' ? (
                <button
                  type="button"
                  onClick={() => setOpenId(m.id)}
                  aria-label={`${m.title}（音频）`}
                  className={cx(
                    focusRing,
                    'flex aspect-4/3 w-full items-center justify-center overflow-hidden rounded-card border border-line-hairline bg-surface-raised text-text-muted',
                  )}
                >
                  <KindIcon kind={m.kind} />
                </button>
              ) : (
                <MediaThumb
                  media={m}
                  alt={m.title}
                  label="缩略图"
                  testId="media-card-thumb"
                  onClick={() => setViewerIndex(viewable.findIndex((x) => x.id === m.id))}
                />
              )}
              <button
                type="button"
                onClick={() => setOpenId(m.id)}
                className={cx(focusRing, 'flex min-w-0 flex-col gap-1 rounded-card px-1 text-left')}
              >
                <span className="truncate text-small text-text-primary">{m.title}</span>
                <span className="flex items-center gap-2 font-mono text-caption text-text-muted tabular-nums">
                  <KindIcon kind={m.kind} />
                  {m.width && m.height ? `${m.width}×${m.height}` : formatDuration(m.durationMs)}
                  {m.refCount > 0 && <span>· 引用 {m.refCount}</span>}
                  {m.needsHevc && <span className="text-status-warning">H.265</span>}
                  {(m.derive?.status === 'pending' || m.derive?.status === 'running') && (
                    // B4-1：上传完成即可用，缩略图在后台出
                    <span role="status">· 正在生成缩略图</span>
                  )}
                  {m.derive?.status === 'failed' && (
                    <span className="text-status-danger">· 缩略图没生成</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {openId && (
        <MediaDetail
          id={openId}
          projectId={projectId}
          onClose={() => setOpenId(null)}
          onView={() => setViewerIndex(viewable.findIndex((m) => m.id === openId))}
        />
      )}
      {list.data && (
        <MediaViewer
          open={viewerIndex !== null}
          items={viewable.map(toViewerItem)}
          index={viewerIndex ?? 0}
          onIndexChange={setViewerIndex}
          onClose={() => setViewerIndex(null)}
          label="媒体"
        />
      )}
    </div>
  )
}

function MediaDetail({
  id,
  projectId,
  onClose,
  onView,
}: {
  id: string
  projectId: string
  onClose: () => void
  onView?: () => void
}) {
  const detail = useQuery({ queryKey: ['media', 'get', id], queryFn: () => api.media.get({ id }) })
  const [tags, setTags] = useState<string | null>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['media'] })
  const save = useMutation({
    mutationFn: () =>
      api.media.update({
        id,
        expectedVersion: detail.data?.version ?? 0,
        tags: (tags ?? '').split(/[,，、\s]+/).filter(Boolean),
      }),
    onSuccess: async () => {
      setTags(null)
      await refresh()
    },
    onError: (e) => toast({ tone: 'danger', title: '没保存成功', description: toUserMessage(e) }),
  })
  const replace = useMutation({
    mutationFn: (file: File) => api.media.replace({ id, file }),
    onSuccess: async () => {
      await refresh()
      toast({ title: '已替换文件', description: '引用处会自动用上新文件' })
    },
    onError: (e) => toast({ tone: 'danger', title: '替换没完成', description: toUserMessage(e) }),
  })
  const retryDerive = useMutation({
    mutationFn: () => api.media.deriveRetry({ id }),
    onSuccess: async () => {
      await refresh()
      toast({ title: '已重新排队生成缩略图' })
    },
    onError: (e) => toast({ tone: 'danger', title: '没能重新排队', description: toUserMessage(e) }),
  })
  const remove = useMutation({
    mutationFn: () => api.media.remove({ id }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['media', projectId] })
      onClose()
    },
    onError: (e) => toast({ tone: 'danger', title: '不能删除', description: toUserMessage(e) }),
  })
  const m = detail.data
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={m?.title ?? '媒体'}
      description={m ? `${m.contentType} · ${formatBytes(m.byteSize)}` : undefined}
    >
      {m && (
        <div className="flex flex-col gap-4">
          <div className="overflow-hidden rounded-card border border-line-hairline bg-surface-raised">
            {m.kind === 'image' && (
              <MediaThumb
                media={m}
                tier={960}
                ratio="auto"
                alt={m.title}
                label="图片"
                testId="media-detail-image"
                className="rounded-none border-0"
                style={{ maxHeight: 'min(60vh, 520px)' }}
                imgClassName="p-2"
                onClick={onView}
              />
            )}
            {m.kind === 'video' && (
              <video
                controls
                preload="metadata"
                poster={m.posterAssetId ? assetUrl(m.posterAssetId) : undefined}
                src={assetUrl(m.assetId)}
                className="w-full bg-surface-inverse"
                style={{ maxHeight: 'min(60vh, 520px)' }}
              >
                <track kind="captions" />
              </video>
            )}
            {m.kind === 'audio' && (
              <audio controls preload="none" src={assetUrl(m.assetId)} className="w-full">
                <track kind="captions" />
              </audio>
            )}
          </div>
          <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-small">
            <dt className="text-text-muted">尺寸</dt>
            <dd className="col-span-2 font-mono text-text-primary tabular-nums">
              {m.width && m.height ? `${m.width}×${m.height}` : '—'}
            </dd>
            <dt className="text-text-muted">时长</dt>
            <dd className="col-span-2 font-mono text-text-primary tabular-nums">
              {formatDuration(m.durationMs)}
            </dd>
            {m.videoCodec && (
              <>
                <dt className="text-text-muted">编码</dt>
                <dd className="col-span-2 text-text-primary">
                  {m.videoCodec === 'hevc'
                    ? 'H.265（终端需支持 HEVC 硬解）'
                    : m.videoCodec === 'h264'
                      ? 'H.264'
                      : m.videoCodec}
                </dd>
              </>
            )}
            <dt className="text-text-muted">缩略图</dt>
            <dd className="col-span-2 font-mono text-text-primary">
              {m.derive?.status === 'pending' || m.derive?.status === 'running' ? (
                <span className="font-sans text-text-secondary">正在生成缩略图，稍等一下</span>
              ) : m.derive?.status === 'failed' ? (
                <span className="flex flex-col gap-2 font-sans">
                  <span className="text-status-danger">{m.derive.error ?? '缩略图没生成'}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={retryDerive.isPending}
                    onClick={() => retryDerive.mutate()}
                  >
                    重试
                  </Button>
                </span>
              ) : m.variants.length ? (
                m.variants.map((v) => `${v.format.toUpperCase()} ${v.width}`).join(' · ')
              ) : (
                '—'
              )}
            </dd>
            <dt className="text-text-muted">引用处</dt>
            <dd className="col-span-2 text-text-primary">
              {m.refs.length || m.usages.length
                ? [
                    ...m.refs.map(
                      (r) =>
                        `${r.poiName}（${r.role === 'cover' ? '封面' : r.role === 'video' ? '视频' : '图集'}）`,
                    ),
                    ...m.usages.map((u) => u.label),
                  ].join('、')
                : '没有被引用'}
            </dd>
          </dl>
          <div className="flex items-end gap-2">
            <div className="flex flex-1 flex-col gap-1 text-small text-text-muted">
              标签（逗号分隔）
              <Input
                aria-label="标签"
                value={tags ?? m.tags.join('，')}
                onChange={(e) => setTags(e.target.value)}
              />
            </div>
            <Button
              variant="secondary"
              disabled={tags === null}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              保存
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              loading={replace.isPending}
              onClick={() => replaceInput.current?.click()}
            >
              替换文件
            </Button>
            <input
              ref={replaceInput}
              type="file"
              className="sr-only"
              onChange={(e) => e.target.files?.[0] && replace.mutate(e.target.files[0])}
            />
            <Button
              variant="ghost"
              disabled={m.refCount + m.usages.length > 0}
              loading={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {m.refCount + m.usages.length > 0
                ? `被 ${m.refCount + m.usages.length} 处引用，不能删除`
                : '删除'}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  )
}
