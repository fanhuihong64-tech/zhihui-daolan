import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { KnowledgeEntry } from '@zhijing/contract'
import {
  Button,
  type Column,
  cx,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  focusRing,
  Input,
  icon,
  Sheet,
  Textarea,
  useToast,
} from '@zhijing/ui'
import { BookOpenText, RefreshCw, Search } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { formatMoment } from '../format.ts'
import { LoadError, RowsSkeleton, toUserMessage } from '../states.tsx'
import { EntryState, KIND_LABEL, langLabel } from './shared.tsx'

const KINDS = [
  { value: '', label: '全部' },
  { value: 'poi', label: '点位内容' },
  { value: 'faq', label: 'FAQ' },
  { value: 'document', label: '文档' },
] as const

const listKey = (projectId: string) => ['knowledge', projectId] as const

/** 点位内容同步：有内容的点位里多少已入库、多少改过待同步；一键同步 */
function SyncBar({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const status = useQuery({
    queryKey: ['knowledge-sync', projectId],
    queryFn: () => api.knowledge.syncStatus({ projectId }),
  })
  const sync = useMutation({
    mutationFn: () => api.knowledge.sync({ projectId }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ['knowledge-sync', projectId] })
      await qc.invalidateQueries({ queryKey: listKey(projectId) })
      toast({
        title: '已同步点位内容',
        description: `新增 ${r.created} 条，更新 ${r.updated} 条，清理 ${r.removed} 条，${r.unchanged} 条没变`,
      })
    },
    onError: (e) => toast({ tone: 'danger', title: '同步没完成', description: toUserMessage(e) }),
  })
  const s = status.data
  const pending = s ? s.stale + s.missing + s.orphaned : 0
  return (
    <section
      aria-label="点位内容同步"
      className="flex flex-wrap items-center gap-3 rounded-card border border-line-hairline bg-surface-card px-4 py-3"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-body text-text-primary">点位内容自动同步</span>
        {s ? (
          <span className="text-small text-text-muted" data-testid="knowledge-sync-status">
            有内容的点位 <span className="font-mono tabular-nums">{s.pois}</span> 个 · 已同步{' '}
            <span className="font-mono tabular-nums">{s.synced}</span> · 待同步{' '}
            <span className={cx('font-mono tabular-nums', s.stale > 0 && 'text-status-warning')}>
              {s.stale}
            </span>{' '}
            · 未入库 <span className="font-mono tabular-nums">{s.missing}</span>
            {s.lastSyncedAt ? ` · 上次 ${formatMoment(s.lastSyncedAt)}` : ''}
          </span>
        ) : (
          <span className="text-small text-text-muted">读取中</span>
        )}
      </div>
      {canManage && (
        <Button
          className="ml-auto"
          variant="secondary"
          size="sm"
          leading={<RefreshCw className="size-4" aria-hidden />}
          loading={sync.isPending}
          disabled={!s || pending === 0}
          onClick={() => sync.mutate()}
        >
          {pending === 0 ? '已是最新' : '同步点位内容'}
        </Button>
      )}
    </section>
  )
}

export function EntriesView({
  projectId,
  canManage,
  initialEntry,
}: {
  projectId: string
  canManage: boolean
  initialEntry?: string | undefined
}) {
  const [kind, setKind] = useState<'' | KnowledgeEntry['kind']>('')
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState<string | null>(initialEntry ?? null)
  const list = useQuery({
    queryKey: [...listKey(projectId), kind, q],
    queryFn: () =>
      api.knowledge.list({
        projectId,
        limit: 100,
        ...(kind ? { kind } : {}),
        ...(q.trim() ? { q: q.trim() } : {}),
      }),
  })
  const counts = list.data?.counts
  const columns: Column<KnowledgeEntry>[] = [
    {
      key: 'title',
      header: '标题',
      grow: 3,
      mobile: 'title',
      cell: (e) => <span className="truncate text-text-primary">{e.title}</span>,
    },
    { key: 'kind', header: '来源', cell: (e) => KIND_LABEL[e.kind] },
    {
      key: 'langs',
      header: '适用语种',
      cell: (e) => (e.langs.length ? e.langs.map(langLabel).join('、') : '不限'),
    },
    {
      key: 'chunks',
      header: '分块',
      align: 'end',
      mono: true,
      cell: (e) => (e.embeddedCount ? `${e.chunkCount}（向量 ${e.embeddedCount}）` : e.chunkCount),
    },
    { key: 'state', header: '状态', mobile: 'trailing', cell: (e) => <EntryState entry={e} /> },
    {
      key: 'updated',
      header: '更新',
      mono: true,
      cell: (e) => <span className="text-text-muted">{formatMoment(e.updatedAt)}</span>,
    },
  ]
  return (
    <div className="flex flex-col gap-4">
      <SyncBar projectId={projectId} canManage={canManage} />
      <div className="flex flex-wrap items-center gap-2">
        {/* biome-ignore lint/a11y/useSemanticElements: 一组切换按钮，不是表单字段集 */}
        <div className="flex gap-1" role="group" aria-label="来源">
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
              {counts && k.value && (
                <span className="ml-1 font-mono tabular-nums opacity-70">{counts[k.value]}</span>
              )}
            </button>
          ))}
        </div>
        <div className="relative w-full tablet:w-(--zj-layout-tooltip)">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-muted"
            aria-hidden
          />
          <Input
            aria-label="按标题或问题搜索"
            placeholder="搜索标题或问题"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-8"
          />
        </div>
      </div>
      {list.isError ? (
        <LoadError error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <RowsSkeleton rows={5} />
      ) : (
        <DataTable
          aria-label="知识条目"
          rows={list.data.items}
          columns={columns}
          getRowId={(e) => e.id}
          onRowOpen={(e) => setOpenId(e.id)}
          viewportClassName="max-h-(--zj-layout-dialog)"
          empty={
            <EmptyState
              icon={<BookOpenText {...icon} aria-hidden />}
              title={kind || q ? '没有符合条件的条目' : '知识库还是空的'}
              description="点位的多语言内容会自动同步进来；也可以新建 FAQ、上传 txt / md / docx / pdf 文档"
            />
          }
        />
      )}
      {openId && (
        <EntrySheet
          id={openId}
          projectId={projectId}
          canManage={canManage}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  )
}

function EntrySheet({
  id,
  projectId,
  canManage,
  onClose,
}: {
  id: string
  projectId: string
  canManage: boolean
  onClose: () => void
}) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [editing, setEditing] = useState(false)
  const entry = useQuery({
    queryKey: ['knowledge-entry', id],
    queryFn: () => api.knowledge.get({ id }),
  })
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['knowledge-entry', id] })
    await qc.invalidateQueries({ queryKey: listKey(projectId) })
  }
  const toggle = useMutation({
    mutationFn: (e: KnowledgeEntry) =>
      api.knowledge.update({
        id: e.id,
        expectedVersion: e.version,
        status: e.status === 'active' ? 'archived' : 'active',
      }),
    onSuccess: refresh,
    onError: (e) => toast({ tone: 'danger', title: '没改成', description: toUserMessage(e) }),
  })
  const remove = useMutation({
    mutationFn: () => api.knowledge.delete({ id }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: listKey(projectId) })
      toast({ title: '已删除' })
      onClose()
    },
    onError: (e) => toast({ tone: 'danger', title: '没删成', description: toUserMessage(e) }),
  })
  const e = entry.data
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={e?.title ?? '知识条目'}
      description={
        e
          ? `${KIND_LABEL[e.kind]} · 修订 ${e.revision} · ${e.chunkCount} 块${e.docName ? ` · ${e.docName}` : ''}`
          : undefined
      }
      footer={
        e && canManage ? (
          <div className="flex w-full flex-wrap gap-2">
            {e.kind === 'faq' && (
              <Button variant="secondary" onClick={() => setEditing(true)}>
                编辑
              </Button>
            )}
            <Button variant="secondary" loading={toggle.isPending} onClick={() => toggle.mutate(e)}>
              {e.status === 'active' ? '停用' : '恢复'}
            </Button>
            {e.kind !== 'poi' && (
              <Button
                variant="ghost"
                className="ml-auto text-status-danger"
                loading={remove.isPending}
                onClick={() => remove.mutate()}
              >
                删除
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      {entry.isError ? (
        <LoadError error={entry.error} onRetry={() => void entry.refetch()} />
      ) : !e ? (
        <RowsSkeleton rows={4} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-small text-text-muted">
            <EntryState entry={e} />
            <span>适用语种：{e.langs.length ? e.langs.map(langLabel).join('、') : '不限'}</span>
            {e.tags.length > 0 && <span>标签：{e.tags.join('、')}</span>}
            {e.expiresAt && <span>有效期至 {formatMoment(e.expiresAt)}</span>}
          </div>
          {e.kind === 'poi' && (
            <p className="text-small text-text-muted">
              这条来自点位的多语言内容，改内容请到「内容」页；点位内容改过后会自动重新切块。
            </p>
          )}
          {e.kind === 'faq' && e.question && (
            <div className="flex flex-col gap-1">
              <span className="text-caption text-text-muted">问题（同义问法）</span>
              <p className="whitespace-pre-line text-body text-text-primary">{e.question}</p>
            </div>
          )}
          <ol aria-label="分块" className="flex flex-col gap-2">
            {e.chunks.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-1 rounded-card border border-line-hairline p-3"
              >
                <div className="flex items-center gap-2 text-caption text-text-muted">
                  <span className="font-mono tabular-nums">#{c.seq + 1}</span>
                  {c.heading && <span className="truncate">{c.heading}</span>}
                  <span className="ml-auto">{langLabel(c.lang)}</span>
                  <span className="font-mono tabular-nums">{c.tokenCount} 词</span>
                </div>
                <p className="whitespace-pre-line text-small text-text-primary">{c.content}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
      {editing && e && (
        <FaqDialog
          projectId={projectId}
          entry={e}
          onClose={() => {
            setEditing(false)
            void refresh()
          }}
        />
      )}
    </Sheet>
  )
}

/** 新建 / 编辑 FAQ：问题一行一个问法，回答按段落切块 */
export function FaqDialog({
  projectId,
  entry,
  onClose,
}: {
  projectId: string
  entry: (KnowledgeEntry & { version: number }) | null
  onClose: () => void
}) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [title, setTitle] = useState(entry?.title ?? '')
  const [question, setQuestion] = useState(entry?.question ?? '')
  const [body, setBody] = useState(entry?.body ?? '')
  const [tags, setTags] = useState(entry?.tags.join('，') ?? '')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setError(null), [title, body])
  const save = useMutation({
    mutationFn: () => {
      const tagList = tags
        .split(/[,，、\s]+/)
        .map((t) => t.trim())
        .filter(Boolean)
      return entry
        ? api.knowledge.update({
            id: entry.id,
            expectedVersion: entry.version,
            title: title.trim(),
            question,
            body: body.trim(),
            tags: tagList,
          })
        : api.knowledge.createFaq({
            projectId,
            title: title.trim(),
            question,
            body: body.trim(),
            tags: tagList,
          })
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: listKey(projectId) })
      toast({ title: entry ? '已保存' : '已新建 FAQ', description: '马上就能在问答试验台里检索到' })
      onClose()
    },
    onError: (e) => setError(toUserMessage(e)),
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!title.trim() || !body.trim()) {
      setError('标题和回答都要填')
      return
    }
    save.mutate()
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={entry ? '编辑 FAQ' : '新建 FAQ'}
      description="问题里把常见的问法都写上（一行一个），检索时都算"
      width="wide"
      dismissible={false}
      footer={
        <>
          <Button type="submit" form="zj-faq" loading={save.isPending}>
            保存
          </Button>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
        </>
      }
    >
      <form id="zj-faq" onSubmit={submit} className="flex flex-col gap-4 pb-1">
        <Field label="标题">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </Field>
        <Field label="问题" hint="一行一个问法" optional>
          <Textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={3} />
        </Field>
        <Field label="回答" error={error ?? undefined}>
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={6} />
        </Field>
        <Field label="标签" hint="用逗号分隔" optional>
          <Input value={tags} onChange={(e) => setTags(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  )
}
