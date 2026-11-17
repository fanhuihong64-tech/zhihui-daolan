/**
 * 最近一次点位表导入：记成一条批量记录，关了面板、提示条消失、刷新页面后
 * 仍能在空间页的「操作记录」里整批撤回。
 *
 * 服务端操作记录是按单个点位写的（每个新建一条），没有「一次导入」这一层；
 * 这里在浏览器里（按空间，存 sessionStorage）记最近一次导入的写入前快照，
 * 撤回走与面板同一套 undoImport。撤回只跑一次：并发点击共用同一个请求，撤回过就不再发。
 */
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '@zhijing/ui'
import { useCallback, useState, useSyncExternalStore } from 'react'
import { api } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import { ObjButton } from '../../objects/components.tsx'
import {
  type ImportResult,
  type ImportWriteDeps,
  type UndoResult,
  undoImport,
} from './import-write.ts'
import { relativeTime } from './operations.ts'

export interface LastImport {
  spaceId: string
  projectId: string
  fileName: string
  at: number
  result: ImportResult
  undone: boolean
}

const STORAGE_KEY = 'zj.poi-import.last'
let records: Record<string, LastImport> | null = null
const listeners = new Set<() => void>()
const inflight = new Map<string, Promise<UndoResult | null>>()

function load(): Record<string, LastImport> {
  if (records) return records
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    records = raw ? (JSON.parse(raw) as Record<string, LastImport>) : {}
  } catch {
    records = {}
  }
  return records
}

function save(next: Record<string, LastImport>) {
  records = next
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 存不下就只留在内存里：本页内照样能撤
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function lastImportOf(spaceId: string): LastImport | null {
  return load()[spaceId] ?? null
}

/** 写完一批就记下来（同一空间只留最近一次） */
export function rememberImport(record: Omit<LastImport, 'undone' | 'at'>) {
  save({ ...load(), [record.spaceId]: { ...record, at: Date.now(), undone: false } })
}

function markUndone(spaceId: string) {
  const current = load()[spaceId]
  if (!current || current.undone) return
  save({ ...load(), [spaceId]: { ...current, undone: true } })
}

export function useLastImport(spaceId: string | undefined): LastImport | null {
  return useSyncExternalStore(
    subscribe,
    () => (spaceId ? (load()[spaceId] ?? null) : null),
    () => null,
  )
}

/** 写入/撤回用的接口：点位与分类都走现有接口，每次带幂等键 */
export function importDeps(projectId: string): ImportWriteDeps {
  return {
    create: (payload, key) =>
      api.poi.create(payload as never, { context: { idempotencyKey: key } }),
    update: (payload, key) =>
      api.poi.update(payload as never, { context: { idempotencyKey: key } }),
    remove: (id, expectedVersion, key) =>
      api.poi.delete({ id, expectedVersion }, { context: { idempotencyKey: key } }),
    get: (id) => api.poi.get({ id }),
    types: {
      create: (name, key) =>
        api.poi.createType({ projectId, name: { zh: name } }, { context: { idempotencyKey: key } }),
      list: async () => (await api.poi.types({ projectId })).items,
      remove: (id, expectedVersion, key) =>
        api.poi.deleteType({ id, expectedVersion }, { context: { idempotencyKey: key } }),
    },
  }
}

/** 撤回最近一次导入：撤过的、正在撤的都不再发请求 */
export function undoLastImport(spaceId: string): Promise<UndoResult | null> {
  const running = inflight.get(spaceId)
  if (running) return running
  const record = lastImportOf(spaceId)
  if (!record || record.undone) return Promise.resolve(null)
  const task = undoImport(record.result, importDeps(record.projectId))
    .then((done) => {
      markUndone(spaceId)
      return done
    })
    .finally(() => inflight.delete(spaceId))
  inflight.set(spaceId, task)
  return task
}

export function undoSummary(done: UndoResult): { title: string; description?: string } {
  const parts = [`删掉 ${done.removed} 个`, `还原 ${done.restored} 个`]
  if (done.removedTypes) parts.push(`删掉新分类 ${done.removedTypes} 个`)
  return {
    title: `已撤销：${parts.join('，')}`,
    ...(done.kept.length ? { description: `${done.kept.length} 个导入后被人改过，保留不动` } : {}),
  }
}

/** 面板与操作记录共用：撤回 + 刷新地图、分类与记录 + 一条结果提示 */
export function useImportUndo(spaceId: string | undefined) {
  const qc = useQueryClient()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const undo = useCallback(async (): Promise<boolean> => {
    if (!spaceId) return false
    const record = lastImportOf(spaceId)
    if (!record || record.undone) return false
    setBusy(true)
    try {
      const done = await undoLastImport(spaceId)
      if (!done) return false
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.pois(record.projectId) }),
        qc.invalidateQueries({ queryKey: keys.poiTypes(record.projectId) }),
        qc.invalidateQueries({ queryKey: keys.spaces(record.projectId) }),
        qc.invalidateQueries({ queryKey: ['space', 'operations'] }),
      ])
      toast.toast({ ...undoSummary(done), tone: 'neutral' })
      return true
    } catch (reason) {
      toast.toast({ title: '撤销没完成', description: (reason as Error).message, tone: 'danger' })
      return false
    } finally {
      setBusy(false)
    }
  }, [spaceId, qc, toast])
  return { undo, busy }
}

export function importTitle(record: LastImport): string {
  const created = record.result.created.length
  const updated = record.result.updated.length
  const parts = [created ? `新建 ${created} 个` : null, updated ? `更新 ${updated} 个` : null]
  return `导入点位表，${parts.filter(Boolean).join('、') || '没有写入'}`
}

/** 操作记录抽屉顶上的一条：最近一次导入，整批撤回 */
export function ImportOperationRow({ spaceId }: { spaceId: string }) {
  const record = useLastImport(spaceId)
  const { undo, busy } = useImportUndo(spaceId)
  if (!record) return null
  return (
    <div
      data-testid="zj-poi-import-history"
      className="flex items-start gap-4 rounded-card border border-line-hairline bg-surface-card p-4"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-body text-text-primary">{importTitle(record)}</span>
        <span className="truncate text-small text-text-muted">
          我 · {relativeTime(new Date(record.at).toISOString())} ·{' '}
          <span className="font-mono">{record.fileName}</span>
        </span>
      </div>
      {record.undone ? (
        <span className="shrink-0 text-small text-text-muted">已撤回</span>
      ) : (
        <ObjButton
          size="sm"
          variant="secondary"
          loading={busy}
          onPress={() => void undo()}
          className="shrink-0"
          data-testid="zj-poi-import-history-undo"
        >
          撤回这次
        </ObjButton>
      )}
    </div>
  )
}
