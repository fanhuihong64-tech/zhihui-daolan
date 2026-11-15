/**
 * 上传面板（B4-1）：媒体库、选图弹窗、点位媒体三个入口共用。
 *
 * 之前三处各写了一遍 `for (const file of files) await api.media.upload(...)`：串行、没有进度、
 * 手机照片原样上传，23.5 MB 在 5 Mbps 上要 39 秒还看不到任何反馈。现在统一到这里：
 * 浏览器先压缩、算哈希秒传、8 MB 分片带进度、断线续传，最多 3 个文件并行。
 *
 * 界面：桌面右下角浮层、手机整宽底部面板；每个文件显示压缩前后大小、字节进度、速度、剩余时间、
 * 取消 / 重试；全部结束给一条汇总 toast（省了多少流量）。
 */

import { useQueryClient } from '@tanstack/react-query'
import type { Media } from '@zhijing/contract'
import { Button, cx, focusRing, Switch, useToast } from '@zhijing/ui'
import { CircleAlert, CircleCheck, Minus, Upload, X } from 'lucide-react'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { api, apiBaseUrl } from '../api/client.ts'
import { formatBytes } from '../pages/content/shared.tsx'
import type { UploadTask } from './uploader.ts'
import { UploadRunner } from './uploader.ts'

export interface UploadOptions {
  projectId: string
  tags?: string[] | undefined
  /** 上传成功一个调一次（挂到点位、选中、刷新列表） */
  onUploaded?: (media: Media) => void | Promise<void>
}

interface UploadApi {
  /** 传一批文件；全部结束后返回成功的那些（失败的只进面板与 toast，不抛） */
  uploadFiles: (files: File[], options: UploadOptions) => Promise<Media[]>
  tasks: UploadTask[]
  keepOriginal: boolean
  setKeepOriginal: (value: boolean) => void
  cancel: (id: string) => void
  retry: (id: string) => void
  /** 「未传完」那一条：用户重新选了文件后校验指纹并续传 */
  resume: (id: string, file: File) => void
  clearFinished: () => void
}

const UploadContext = createContext<UploadApi | null>(null)

export function useUpload(): UploadApi {
  const api = useContext(UploadContext)
  if (!api) throw new Error('useUpload 需要在 <UploadProvider> 内使用')
  return api
}

const KEEP_ORIGINAL_KEY = 'zj.upload.keepOriginal'

export function UploadProvider({
  children,
  runner,
}: {
  children: ReactNode
  /** 单测注入假的调度器；不传时用真实接口 */
  runner?: UploadRunner
}) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [tasks, setTasks] = useState<UploadTask[]>([])
  const [keepOriginal, setKeepOriginalState] = useState(
    () => localStorage.getItem(KEEP_ORIGINAL_KEY) === '1',
  )
  const engine = useMemo(
    () =>
      runner ??
      new UploadRunner({
        baseUrl: apiBaseUrl,
        lookup: (input) => api.media.lookup(input),
        uploadStart: (input) => api.media.uploadStart(input),
        uploadComplete: (input) => api.media.uploadComplete(input),
      }),
    [runner],
  )
  // 恢复出来的「未传完」传完后 list 要出现这条素材（它们没有页面侧的 onUploaded 回调）
  const announced = useRef(new Set<string>())

  useEffect(() => {
    // 先订阅再恢复：恢复会推一次任务列表，订阅晚了这一下就丢了（面板会空着）
    const unsubscribe = engine.subscribe(() => {
      const list = engine.tasks()
      setTasks(list)
      for (const task of list) {
        if (task.status !== 'done' || !task.id.startsWith('resume-')) continue
        if (announced.current.has(task.id)) continue
        announced.current.add(task.id)
        void queryClient.invalidateQueries({ queryKey: ['media'] })
      }
    })
    engine.restorePending()
    setTasks(engine.tasks())
    return unsubscribe
  }, [engine, queryClient])

  const setKeepOriginal = useCallback((value: boolean) => {
    setKeepOriginalState(value)
    localStorage.setItem(KEEP_ORIGINAL_KEY, value ? '1' : '0')
  }, [])

  const uploadFiles = useCallback(
    async (files: File[], options: UploadOptions) => {
      const results = await Promise.allSettled(
        files.map((file) => {
          const id = engine.add({
            file,
            projectId: options.projectId,
            tags: options.tags,
            keepOriginal,
            onUploaded: options.onUploaded,
          })
          return engine.waitFor(id)
        }),
      )
      const media = results
        .filter((r): r is PromiseFulfilledResult<Media> => r.status === 'fulfilled')
        .map((r) => r.value)
      const failed = results.length - media.length
      if (failed > 0)
        toast({
          tone: 'danger',
          title: `${media.length} 个传好了，${failed} 个没传完`,
          description: '在上传面板里点「重试」接着传，已传的部分不会重来',
        })
      return media
    },
    [engine, keepOriginal, toast],
  )

  const value = useMemo<UploadApi>(
    () => ({
      uploadFiles,
      tasks,
      keepOriginal,
      setKeepOriginal,
      cancel: (id) => engine.cancel(id),
      retry: (id) => engine.retry(id),
      resume: (id, file) => void engine.resume(id, file),
      clearFinished: () => engine.clearFinished(),
    }),
    [engine, uploadFiles, tasks, keepOriginal, setKeepOriginal],
  )

  return (
    <UploadContext.Provider value={value}>
      {children}
      <UploadTray />
    </UploadContext.Provider>
  )
}

const STATUS_TEXT: Record<UploadTask['status'], string> = {
  queued: '排队中',
  compressing: '压缩中',
  hashing: '计算校验',
  checking: '检查是否传过',
  uploading: '上传中',
  completing: '收尾',
  done: '已上传',
  failed: '失败',
  cancelled: '已取消',
  paused: '未传完',
}

function progressOf(task: UploadTask): number {
  if (task.status === 'done') return 1
  const total = task.uploadSize ?? task.originalSize
  if (!total) return 0
  return Math.min(1, task.received / total)
}

function StatusLine({ task }: { task: UploadTask }) {
  if (task.status === 'failed')
    return <span className="text-status-danger">{task.error ?? '上传失败'}</span>
  if (task.status === 'paused')
    return (
      <span className={task.error ? 'text-status-danger' : 'text-text-secondary'}>
        {task.error ?? '未传完'}
        {!task.error && task.notice && <span className="text-text-muted"> · {task.notice}</span>}
      </span>
    )
  if (task.status === 'done')
    return (
      <span className="text-status-success">
        {task.deduped ? '内容相同，直接用了已有的' : '已上传'}
      </span>
    )
  return (
    <span className="text-text-secondary">
      {STATUS_TEXT[task.status]}
      {task.status === 'uploading' && task.speedBps > 0 && (
        <span className="text-text-muted">
          {' '}
          · {formatBytes(task.speedBps)}/s
          {task.etaMs !== null && ` · 还剩 ${formatEta(task.etaMs)}`}
        </span>
      )}
      {task.notice && <span className="text-text-muted"> · {task.notice}</span>}
    </span>
  )
}

export function formatEta(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  return `${minutes} 分 ${seconds % 60} 秒`
}

function ResumeButton({ task }: { task: UploadTask }) {
  const { resume } = useUpload()
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        className="hidden"
        data-testid={`upload-resume-input-${task.id}`}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) resume(task.id, file)
        }}
      />
      <Button size="sm" variant="secondary" onClick={() => input.current?.click()}>
        接着传
      </Button>
    </>
  )
}

function UploadRow({ task }: { task: UploadTask }) {
  const { cancel, retry } = useUpload()
  const done = task.status === 'done'
  const failed = task.status === 'failed'
  const paused = task.status === 'paused'
  return (
    <li className="flex flex-col gap-1 py-2">
      <div className="flex items-start gap-2">
        <span
          className="min-w-0 flex-1 truncate text-small text-text-primary"
          title={task.fileName}
        >
          {task.fileName}
        </span>
        {done ? (
          <CircleCheck className="size-4 shrink-0 text-status-success" aria-hidden />
        ) : failed ? (
          <CircleAlert className="size-4 shrink-0 text-status-danger" aria-hidden />
        ) : (
          <button
            type="button"
            onClick={() => cancel(task.id)}
            className={cx(
              focusRing,
              'shrink-0 rounded-control p-1 text-text-muted hover:text-text-primary',
            )}
            aria-label={`取消上传 ${task.fileName}`}
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 text-caption text-text-muted">
        <StatusLine task={task} />
        <span className="shrink-0 font-mono tabular-nums" data-testid="upload-size">
          {formatBytes(task.originalSize)}
          {task.compressed && task.uploadSize !== null && (
            <span className="text-text-secondary"> → {formatBytes(task.uploadSize)}</span>
          )}
        </span>
      </div>
      {!done && (
        <div className="h-1 overflow-hidden rounded-round bg-surface-raised" aria-hidden>
          <div
            className={cx(
              'h-full rounded-round transition-colors duration-200',
              failed ? 'bg-status-danger' : 'bg-text-primary',
            )}
            style={{ width: `${Math.round(progressOf(task) * 100)}%` }}
          />
        </div>
      )}
      {(failed || task.status === 'cancelled') && (
        <div className="flex justify-end">
          <Button size="sm" variant="secondary" onClick={() => retry(task.id)}>
            重试
          </Button>
        </div>
      )}
      {paused && (
        <div className="flex justify-end">
          <ResumeButton task={task} />
        </div>
      )}
    </li>
  )
}

export function UploadTray() {
  const { tasks, keepOriginal, setKeepOriginal, clearFinished } = useUpload()
  const [collapsed, setCollapsed] = useState(false)
  // 全部传完后自动收成一个小条（不挡页面右下角的操作），点它再展开看明细
  const [showDone, setShowDone] = useState(false)
  const finishedRef = useRef(0)
  const { toast } = useToast()
  const active = tasks.filter((t) => !['done', 'failed', 'cancelled'].includes(t.status))
  const running = active.filter((t) => t.status !== 'paused')
  const paused = active.filter((t) => t.status === 'paused')
  const finished = tasks.filter((t) => t.status === 'done')

  // 一批全部结束给一条汇总（不做逐条 toast）
  useEffect(() => {
    if (finished.length === 0) return
    if (active.length > 0) return
    if (finishedRef.current === finished.length) return
    finishedRef.current = finished.length
    const saved = finished.reduce(
      (sum, t) => sum + Math.max(0, t.originalSize - (t.uploadSize ?? t.originalSize)),
      0,
    )
    const deduped = finished.filter((t) => t.deduped).length
    toast({
      title: `已上传 ${finished.length} 个文件`,
      ...(saved > 0 || deduped > 0
        ? {
            description: [
              deduped > 0 ? `${deduped} 个内容相同直接复用` : '',
              saved > 0 ? `压缩省下 ${formatBytes(saved)} 流量` : '',
            ]
              .filter(Boolean)
              .join(' · '),
          }
        : {}),
    })
  }, [active.length, finished, toast])

  if (tasks.length === 0) return null

  const allDone = active.length === 0 && finished.length > 0
  if (collapsed || (allDone && !showDone))
    return (
      <button
        type="button"
        onClick={() => {
          setCollapsed(false)
          setShowDone(true)
        }}
        data-testid="upload-tray-pill"
        className={cx(
          focusRing,
          'fixed right-4 bottom-4 z-40 flex items-center gap-2 rounded-round border border-line-hairline bg-surface-card px-4 py-2 text-small text-text-primary shadow-lg',
        )}
      >
        <Upload className="size-4" aria-hidden />
        {allDone
          ? `已上传 ${finished.length} 个`
          : running.length === 0 && paused.length > 0
            ? `未传完 ${paused.length} 个`
            : `上传 ${finished.length + 1}/${tasks.length}`}
      </button>
    )

  return (
    <section
      aria-label="上传进度"
      data-testid="upload-tray"
      className={cx(
        'fixed inset-x-0 bottom-0 z-40 flex max-h-(--zj-layout-sheet) flex-col border-t border-line-hairline bg-surface-card shadow-lg',
        'tablet:inset-x-auto tablet:right-4 tablet:bottom-4 tablet:w-(--zj-layout-tooltip) tablet:rounded-card tablet:border',
      )}
    >
      <header className="flex items-center justify-between gap-2 border-b border-line-hairline px-4 py-2">
        <div className="min-w-0">
          <p className="text-small text-text-primary">
            {running.length > 0
              ? `正在上传 ${tasks.length - active.length + 1}/${tasks.length}`
              : paused.length > 0
                ? `未传完 ${paused.length} 个`
                : `上传完成 ${finished.length} 个`}
          </p>
          <p className="text-caption text-text-muted">
            照片会自动压到长边 4096，需要原图可打开下面的开关
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          className={cx(
            focusRing,
            'shrink-0 rounded-control p-1 text-text-muted hover:text-text-primary',
          )}
          aria-label="收起上传面板"
        >
          <Minus className="size-4" aria-hidden />
        </button>
      </header>
      <div className="border-b border-line-hairline px-4 py-2">
        <Switch
          checked={keepOriginal}
          onCheckedChange={setKeepOriginal}
          label="保留原图"
          description="不压缩，上传更慢更费流量；只对下一次选的文件生效"
        />
      </div>
      <ul className="min-h-0 flex-1 divide-y divide-line-hairline overflow-y-auto px-4">
        {tasks.map((task) => (
          <UploadRow key={task.id} task={task} />
        ))}
      </ul>
      <footer className="flex justify-end gap-2 border-t border-line-hairline px-4 py-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            clearFinished()
            setShowDone(false)
          }}
        >
          清除已完成
        </Button>
      </footer>
    </section>
  )
}
