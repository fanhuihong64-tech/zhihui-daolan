/**
 * 分类（原「点位类型」）独立一页：列表 + 改名 + 拖动排序 + 直接删。
 * 分类只管归类筛选，与图标无关——这里不出现图标，也不提供上传。
 * 删除：0 个点位直接删并可撤销；有点位时只有「以它为唯一分类」的点位需要在弹窗里选转去哪个分类
 * （默认未分类），同时属于别的分类的点位只摘掉这一条，不问。
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Poi, PoiType } from '@zhijing/contract'
import { Input, Select, Sheet, useToast } from '@zhijing/ui'
import { Check, GripVertical, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client.ts'
import { can, useSession } from '../auth/session.tsx'
import { keys, usePoiTypes } from '../api/queries.ts'
import { useCurrentProject } from '../shell/project.ts'
import { Page } from './page.tsx'
import { LoadError, RowsSkeleton } from './states.tsx'

const icon = { size: 16, strokeWidth: 1.75 } as const

export function PoiTypesPage() {
  const session = useSession()
  const canEdit = can(session, 'space.poi.create')
  const { project } = useCurrentProject()
  const projectId = project?.id
  const qc = useQueryClient()
  const { toast } = useToast()
  const types = usePoiTypes(projectId)
  const pois = useQuery({
    queryKey: ['poi', 'list', projectId, 'types-page'],
    queryFn: () => api.poi.list({ projectId: projectId as string, limit: 2000 }),
    enabled: Boolean(projectId),
  })
  const [draftName, setDraftName] = useState('')
  const [creating, setCreating] = useState(false)
  const [newOpen, setNewOpen] = useState(false)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<PoiType | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.poiTypes(projectId ?? '') }),
      qc.invalidateQueries({ queryKey: keys.pois(projectId ?? '') }),
    ])

  const poisOf = useMemo(() => {
    const map = new Map<string, Poi[]>()
    for (const p of pois.data?.items ?? [])
      for (const typeId of p.typeIds) {
        const list = map.get(typeId) ?? []
        list.push(p)
        map.set(typeId, list)
      }
    return map
  }, [pois.data])

  const create = async () => {
    if (!projectId || !draftName.trim()) return
    setCreating(true)
    try {
      await api.poi.createType({ projectId, name: { zh: draftName.trim() } })
      setDraftName('')
      setNewOpen(false)
      await refresh()
    } catch (e) {
      toast({ tone: 'danger', title: '没建成', description: (e as Error).message })
    } finally {
      setCreating(false)
    }
  }

  const rename = async () => {
    if (!editing) return
    const name = editing.name.trim()
    const type = (types.data ?? []).find((t) => t.id === editing.id)
    if (!type || !name || name === type.name.zh) {
      setEditing(null)
      return
    }
    try {
      await api.poi.updateType({
        id: type.id,
        expectedVersion: type.version,
        name: { ...type.name, zh: name },
      })
      setEditing(null)
      await refresh()
    } catch (e) {
      toast({ tone: 'danger', title: '没改成', description: (e as Error).message })
    }
  }

  const remove = async (type: PoiType, transferToId: string | null) => {
    try {
      const result = await api.poi.deleteType({
        id: type.id,
        expectedVersion: type.version,
        transferToId,
      })
      setDeleting(null)
      await refresh()
      toast({
        title: `已删除「${type.name.zh}」`,
        description: result.movedPois ? `${result.movedPois} 个点位已转走` : undefined,
        tone: 'success',
        onUndo: () =>
          void api.poi
            .createType({ projectId: projectId as string, name: type.name, iconKey: type.iconKey })
            .then(() => refresh()),
      })
    } catch (e) {
      toast({ tone: 'danger', title: '没删掉', description: (e as Error).message })
    }
  }

  const reorder = async (fromId: string, toId: string) => {
    const list = [...(types.data ?? [])]
    const from = list.findIndex((t) => t.id === fromId)
    const to = list.findIndex((t) => t.id === toId)
    if (from < 0 || to < 0 || from === to) return
    const [moved] = list.splice(from, 1)
    list.splice(to, 0, moved as PoiType)
    try {
      await api.poi.reorderTypes({ projectId: projectId as string, ids: list.map((t) => t.id) })
      await refresh()
    } catch (e) {
      toast({ tone: 'danger', title: '没排好', description: (e as Error).message })
    }
  }

  if (!project) return null
  if (types.error) return <LoadError error={types.error} onRetry={() => void types.refetch()} />

  const exclusiveOf = (type: PoiType) =>
    (poisOf.get(type.id) ?? []).filter((p) => p.typeIds.length === 1)

  return (
    <Page
      title="分类"
      description={project.name}
      actions={
        canEdit ? (
          <button
            type="button"
            onClick={() => setNewOpen(true)}
            className="zj-obj-btn"
            data-variant="primary"
            data-size="md"
            data-testid="zj-new-type-primary"
          >
            <Plus {...icon} aria-hidden />
            新建分类
          </button>
        ) : undefined
      }
    >
      <div className="flex max-w-(--zj-layout-sheet) flex-col gap-4">
        {newOpen && (
          <div className="flex items-center gap-2">
            <Input
              aria-label="分类名称"
              autoFocus
              value={draftName}
              maxLength={20}
              placeholder="分类名"
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void create()
                if (e.key === 'Escape') setNewOpen(false)
              }}
            />
            <button
              type="button"
              onClick={() => void create()}
              disabled={creating || !draftName.trim()}
              className="zj-obj-btn"
              data-variant="primary"
              data-size="md"
            >
              <Check {...icon} aria-hidden />
              建好
            </button>
          </div>
        )}
        {types.isPending ? (
          <RowsSkeleton rows={4} />
        ) : (
          <ul className="flex flex-col rounded-card border border-line-hairline bg-surface-card">
            {(types.data ?? []).map((type) => {
              const count = poisOf.get(type.id)?.length ?? 0
              return (
                <li
                  key={type.id}
                  draggable={canEdit}
                  onDragStart={() => setDragging(type.id)}
                  onDragOver={(e) => {
                    if (dragging) e.preventDefault()
                  }}
                  onDrop={() => {
                    if (dragging) void reorder(dragging, type.id)
                    setDragging(null)
                  }}
                  data-testid={`zj-type-row-${type.id}`}
                  className="flex min-h-12 items-center gap-2 border-t border-line-hairline px-3 py-2 first:border-t-0"
                >
                  <GripVertical
                    {...icon}
                    aria-hidden
                    className="shrink-0 cursor-grab text-text-muted"
                  />
                  {editing?.id === type.id ? (
                    <Input
                      aria-label={`改「${type.name.zh}」的名字`}
                      value={editing.name}
                      autoFocus
                      maxLength={20}
                      onChange={(e) => setEditing({ id: type.id, name: e.target.value })}
                      onBlur={() => void rename()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void rename()
                        if (e.key === 'Escape') setEditing(null)
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setEditing({ id: type.id, name: type.name.zh })}
                      className="min-w-0 flex-1 truncate text-left text-body text-text-primary"
                    >
                      {type.name.zh}
                    </button>
                  )}
                  <span className="shrink-0 font-mono text-small text-text-muted tabular-nums">
                    {count}
                  </span>
                  <button
                    type="button"
                    aria-label={`删除分类「${type.name.zh}」`}
                    disabled={!canEdit}
                    onClick={() => {
                      if (count === 0) void remove(type, null)
                      else setDeleting(type)
                    }}
                    data-testid={`zj-type-delete-${type.id}`}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-control text-text-secondary transition-colors hover:bg-surface-hover hover:text-status-danger disabled:opacity-40"
                  >
                    <Trash2 {...icon} aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <DeleteTypeSheet
        type={deleting}
        exclusive={deleting ? exclusiveOf(deleting) : []}
        others={(types.data ?? []).filter((t) => t.id !== deleting?.id)}
        onClose={() => setDeleting(null)}
        onConfirm={(transferToId) => deleting && void remove(deleting, transferToId)}
      />
    </Page>
  )
}

/** 删有点位的分类：只列「以它为唯一分类」的点位，选一个转去的地方（默认未分类） */
function DeleteTypeSheet({
  type,
  exclusive,
  others,
  onClose,
  onConfirm,
}: {
  type: PoiType | null
  exclusive: Poi[]
  others: readonly PoiType[]
  onClose: () => void
  onConfirm: (transferToId: string | null) => void
}) {
  const [target, setTarget] = useState<string>('')
  useEffect(() => setTarget(''), [type?.id])
  if (!type) return null
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={`删除「${type.name.zh}」`}
      footer={
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={onClose} className="zj-obj-btn" data-variant="secondary">
            取消
          </button>
          <button
            type="button"
            onClick={() => onConfirm(target || null)}
            className="zj-obj-btn"
            data-variant="primary"
          >
            删除
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {exclusive.length > 0 && (
          <>
            <p className="text-body text-text-primary">
              这 {exclusive.length} 个点位只属于这个分类，删除后转到：
            </p>
            <Select
              aria-label="转到哪个分类"
              value={target || '__none'}
              onValueChange={(v) => setTarget(v === '__none' ? '' : v)}
              options={[
                { value: '__none', label: '未分类' },
                ...others.map((t) => ({ value: t.id, label: t.name.zh })),
              ]}
            />
            <ul className="flex max-h-48 flex-col overflow-auto rounded-control bg-surface-raised px-3 py-2 text-small text-text-secondary">
              {exclusive.map((p) => (
                <li key={p.id} className="truncate">
                  {p.name.zh}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="text-small text-text-secondary">
          同时属于别的分类的点位只去掉这个分类，不会被移走。
        </p>
      </div>
    </Sheet>
  )
}
