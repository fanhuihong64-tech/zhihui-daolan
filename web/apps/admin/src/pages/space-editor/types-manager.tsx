import { useQueryClient } from '@tanstack/react-query'
import type { PoiType } from '@zhijing/contract'
import { Button, Dialog, Field, Input, Notice, Select, useToast } from '@zhijing/ui'
import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api/client.ts'
import { keys, usePoiTypes } from '../../api/queries.ts'
import { toUserMessage } from '../states.tsx'
import { IconGlyph } from './icon-glyph.tsx'
import { IconPicker } from './panels.tsx'

/**
 * 类型管理：改名、换图标、上下排序、合并、删除（点位自动转移）。
 * 类型只有一层；新建也可以在点位编辑里打字即建，这里管存量。
 */
export function TypesManager({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const types = usePoiTypes(open ? projectId : undefined)
  const qc = useQueryClient()
  const toast = useToast()
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const items = types.data ?? []
  const refresh = () => qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) })

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setError(null)
    try {
      await fn()
      await refresh()
      toast.toast({ title: ok, tone: 'success' })
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  const move = (index: number, dir: -1 | 1) => {
    const ids = items.map((t) => t.id)
    const target = index + dir
    if (target < 0 || target >= ids.length) return
    const [moved] = ids.splice(index, 1)
    if (!moved) return
    ids.splice(target, 0, moved)
    void run(() => api.poi.reorderTypes({ projectId, ids }), '顺序已保存')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="点位类型"
      description="类型只有一层，决定终端上怎么分类、用什么图标。删掉类型时，它的点位会转到你指定的类型（或未分类）。"
    >
      <div className="flex max-h-(--zj-layout-dialog) flex-col gap-4 overflow-auto">
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Field label="新建类型">
              <Input
                aria-label="新类型名称"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="如 茶室、观景台"
              />
            </Field>
          </div>
          <Button
            variant="secondary"
            disabled={!newName.trim()}
            onClick={() =>
              void run(async () => {
                await api.poi.createType({ projectId, name: { zh: newName.trim() } })
                setNewName('')
              }, `已新建类型「${newName.trim()}」`)
            }
          >
            <Plus className="size-4" aria-hidden />
            新建
          </Button>
        </div>
        <ul className="flex flex-col divide-y divide-line-hairline">
          {items.map((t, i) => (
            <TypeRow
              key={t.id}
              type={t}
              all={items}
              first={i === 0}
              last={i === items.length - 1}
              onMove={(dir) => move(i, dir)}
              run={run}
            />
          ))}
        </ul>
        {items.length === 0 && !types.isPending && (
          <p className="text-small text-text-muted">
            还没有类型，在上面新建，或在点位里输入类型名自动建。
          </p>
        )}
      </div>
    </Dialog>
  )
}

function TypeRow({
  type,
  all,
  first,
  last,
  onMove,
  run,
}: {
  type: PoiType
  all: readonly PoiType[]
  first: boolean
  last: boolean
  onMove: (dir: -1 | 1) => void
  run: (fn: () => Promise<unknown>, ok: string) => Promise<void>
}) {
  const [name, setName] = useState(type.name.zh)
  const [pickingIcon, setPickingIcon] = useState(false)
  const [mergeTo, setMergeTo] = useState('')
  const [transferTo, setTransferTo] = useState('')
  const others = all.filter((t) => t.id !== type.id)
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex size-8 shrink-0 items-center justify-center rounded-control border border-line-hairline text-text-secondary hover:bg-surface-hover"
          aria-label={`给「${type.name.zh}」换图标`}
          onClick={() => setPickingIcon((v) => !v)}
        >
          {type.iconKey ? (
            <IconGlyph name={type.iconKey} />
          ) : (
            <span className="text-caption">无</span>
          )}
        </button>
        <Input
          aria-label="类型名称"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="flex-1"
        />
        <span className="shrink-0 font-mono text-small text-text-muted tabular-nums">
          {type.poiCount} 个点位
        </span>
        <Button variant="ghost" aria-label="上移" disabled={first} onClick={() => onMove(-1)}>
          <ArrowUp className="size-4" aria-hidden />
        </Button>
        <Button variant="ghost" aria-label="下移" disabled={last} onClick={() => onMove(1)}>
          <ArrowDown className="size-4" aria-hidden />
        </Button>
        <Button
          variant="secondary"
          disabled={name.trim() === type.name.zh || !name.trim()}
          onClick={() =>
            void run(
              () =>
                api.poi.updateType({
                  id: type.id,
                  expectedVersion: type.version,
                  name: { zh: name.trim() },
                }),
              '已改名',
            )
          }
        >
          改名
        </Button>
      </div>
      {pickingIcon && (
        <IconPicker
          value={type.iconKey}
          onChange={(key) =>
            void run(
              () =>
                api.poi.updateType({ id: type.id, expectedVersion: type.version, iconKey: key }),
              '图标已换',
            )
          }
        />
      )}
      <div className="flex flex-wrap items-center gap-2 text-small">
        <Select
          size="sm"
          aria-label="合并到"
          placeholder="合并到…"
          options={others.map((t) => ({ value: t.id, label: t.name.zh }))}
          value={mergeTo}
          onValueChange={setMergeTo}
        />
        <Button
          variant="ghost"
          disabled={!mergeTo}
          onClick={() =>
            void run(
              () => api.poi.mergeTypes({ fromId: type.id, toId: mergeTo }),
              `已合并到「${others.find((t) => t.id === mergeTo)?.name.zh ?? ''}」`,
            )
          }
        >
          合并
        </Button>
        <Select
          size="sm"
          aria-label="删除后点位转到"
          placeholder="删除后转到…"
          options={[
            { value: '', label: '未分类' },
            ...others.map((t) => ({ value: t.id, label: t.name.zh })),
          ]}
          value={transferTo}
          onValueChange={setTransferTo}
        />
        <Button
          variant="ghost"
          onClick={() =>
            void run(
              () =>
                api.poi.deleteType({
                  id: type.id,
                  expectedVersion: type.version,
                  ...(transferTo ? { transferToId: transferTo } : {}),
                }),
              `已删除「${type.name.zh}」`,
            )
          }
        >
          删除
        </Button>
      </div>
    </li>
  )
}
