import { useQueryClient } from '@tanstack/react-query'
import type { PoiType } from '@zhijing/contract'
import { Button, Dialog, Field, IconButton, Input, Menu, Notice, useToast } from '@zhijing/ui'
import { GripVertical, MoreHorizontal, Plus, Undo2, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { keys, usePois, usePoiTypes } from '../../api/queries.ts'
import { ObjButton } from '../../objects/components.tsx'
import { toUserMessage } from '../states.tsx'
import { moveBy, moveItem } from './drag-sort.ts'
import { IconGlyph } from './icon-glyph.tsx'
import { IconPicker } from './panels.tsx'
import {
  createUndoSlot,
  deleteConfirmText,
  makeSnapshot,
  mergeConfirmText,
  restoredTypeOrder,
  type TypeUndoSnapshot,
  type UndoSlot,
  undoFocusReturn,
  undoNoticeText,
  validateTypeIconFile,
} from './types-manager-logic.ts'

/**
 * 后端新增的类型图标上传接口（R24）：契约已定版为 poi.uploadTypeIcon
 * （POST /poi-types/{id}/icon，SVG/PNG ≤512 KB，服务端单色化后返回更新后的类型）。
 * 这里用窄类型转换调用，契约 dist 重新 gen 后即与 api.poi 的正式类型合流。
 */
const uploadTypeIcon = (input: { id: string; file: File }): Promise<PoiType> =>
  (
    api.poi as unknown as {
      uploadTypeIcon: (input: { id: string; file: File }) => Promise<PoiType>
    }
  ).uploadTypeIcon(input)

type ConfirmState =
  | { kind: 'delete'; from: PoiType; to: PoiType | null }
  | { kind: 'merge'; from: PoiType; to: PoiType }
  | null

/**
 * 类型管理（R21）：一行一个类型——拖柄、图标、就地改名、点位数、更多菜单
 * （合并到、删除并转到、上传自定义图标、上下移动）。390 下也不溢出。
 * 删除/合并先弹确认（写清 N 个点位转到 X），完成后可撤销（见 types-manager-logic 的快照机制）。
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
  const pois = usePois(open ? projectId : undefined)
  const qc = useQueryClient()
  const toast = useToast()
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmState>(null)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  // C09：删除/合并成功后在弹窗顶部就地出一行撤销（键盘可达、点击不关弹窗）；
  // 它只是 UndoSlot 的另一个入口，状态本体仍在槽里，两边谁先撤销谁生效
  const [undoNotice, setUndoNotice] = useState<TypeUndoSnapshot | null>(null)
  // B08：撤销快照放命令式槽（不用 useState）：doConfirm 与 toast 的 onUndo 在
  // 同一次事件链里生成，闭包读 state 只能读到更新前的 null，撤销永远失效
  const [undoSlot] = useState<UndoSlot<TypeUndoSnapshot>>(() => createUndoSlot())
  const iconInput = useRef<HTMLInputElement>(null)
  const iconTarget = useRef<PoiType | null>(null)

  // R17：本弹窗打开期间给 body 打标记，admin 的 styles.css 据此在小屏把通知区移到顶部，
  // 免得 390 下 toast 正压在弹窗底部（撤销行与操作按钮都在底部）
  useEffect(() => {
    if (!open) return
    document.body.classList.add('zj-modal-toast-top')
    return () => document.body.classList.remove('zj-modal-toast-top')
  }, [open])
  // 第四轮 C09：撤销行一出现就把焦点直达它的「撤销」按钮（省去几十次 Tab）；
  // 行消失时若焦点随之会丢，还给当初触发删除/合并的那行菜单按钮、再不行退弹窗标题
  const undoButtonRef = useRef<HTMLButtonElement>(null)
  const noticeRowRef = useRef<HTMLDivElement>(null)
  const noticeDialogRef = useRef<HTMLElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const noticeHadFocusRef = useRef(false)
  const noticeFocusLostRef = useRef(false)

  // 焦点兜底：退到弹窗标题（标题本不可聚焦，临时给 -1；行已卸载，弹窗元素在行出现时先存好）
  const focusDialogTitle = () => {
    const dialog = noticeDialogRef.current
    if (!dialog) return
    const title = dialog.querySelector<HTMLElement>('h2')
    const target = title ?? dialog
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
    target.focus()
  }

  useEffect(() => {
    if (undoNotice) {
      // 行出现（含换上新一次操作的撤销行）：焦点直达撤销按钮，并记下所在弹窗备退焦用
      noticeDialogRef.current =
        undoButtonRef.current?.closest<HTMLElement>('[role="dialog"]') ?? null
      undoButtonRef.current?.focus()
      noticeHadFocusRef.current = true
      return
    }
    if (!noticeHadFocusRef.current) return
    noticeHadFocusRef.current = false
    const target = undoFocusReturn({
      noticeHadFocus: true,
      focusLost: noticeFocusLostRef.current,
      savedConnected: !!returnFocusRef.current?.isConnected,
    })
    noticeFocusLostRef.current = false
    if (target === 'saved') returnFocusRef.current?.focus()
    else if (target === 'title') focusDialogTitle()
  }, [undoNotice])
  const items = types.data ?? []
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) })
    void qc.invalidateQueries({ queryKey: keys.pois(projectId) })
  }

  const run = async (
    fn: () => Promise<unknown>,
    ok: string,
    undoSnap?: TypeUndoSnapshot | null,
  ) => {
    setError(null)
    try {
      await fn()
      // 快照在操作成功后才入槽并亮出弹窗内撤销行（C09）：失败时两处都不给撤销
      if (undoSnap) {
        undoSlot.set(undoSnap)
        setUndoNotice(undoSnap)
      }
      refresh()
      toast.toast({
        title: ok,
        tone: 'success',
        ...(undoSnap ? { onUndo: () => void undoLast('toast') } : {}),
      })
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  const reorder = (next: readonly PoiType[]) =>
    void run(() => api.poi.reorderTypes({ projectId, ids: next.map((t) => t.id) }), '顺序已保存')

  const poiIdsOf = (typeId: string) =>
    (pois.data ?? []).filter((p) => p.typeId === typeId).map((p) => p.id)

  /**
   * 撤销删除/合并：重建同名类型（新 ID），把快照里的点位逐个改回去，
   * 并按删除前的顺序归位（C07）。toast 与弹窗内撤销行（C09）共用本通路：
   * 快照被任一处 take 后，另一处再点只提示「已撤销」，不报错、不重复执行。
   */
  const undoLast = async (source: 'toast' | 'notice') => {
    // 行马上要卸载：先记下焦点是否在行内（在行内 = 卸载后会落到 body，需要还焦点）
    const active = document.activeElement
    noticeFocusLostRef.current =
      !active || active === document.body || (noticeRowRef.current?.contains(active) ?? false)
    const snap = undoSlot.take()
    if (!snap) {
      setUndoNotice(null)
      if (source === 'toast') toast.toast({ title: '这条操作已经撤销过了', tone: 'neutral' })
      return
    }
    setUndoNotice(null)
    try {
      const recreated = await api.poi.createType({
        projectId,
        name: snap.removedType.name,
        ...(snap.removedType.iconKey ? { iconKey: snap.removedType.iconKey } : {}),
      })
      for (let i = 0; i < snap.poiIds.length; i += 500)
        await api.poi.batchUpdate({
          items: snap.poiIds.slice(i, i + 500).map((id) => ({ id, typeId: recreated.id })),
        })
      // C07：重建的类型默认排在末尾，按删除前顺序写回；顺序没变就不多写一次
      const fresh = (await api.poi.types({ projectId })).items
      const order = restoredTypeOrder(
        snap.orderIds,
        snap.removedType.id,
        recreated.id,
        fresh.map((t) => t.id),
      )
      if (order.join('|') !== fresh.map((t) => t.id).join('|'))
        await api.poi.reorderTypes({ projectId, ids: order })
      refresh()
      toast.toast({ title: `已撤销，点位已转回「${snap.removedType.name.zh}」`, tone: 'success' })
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  const doConfirm = () => {
    if (!confirm) return
    const c = confirm
    setConfirm(null)
    // C09 回焦目标：触发本次删除/合并的那一行菜单按钮（行还在主弹窗里，按无障碍名找）
    const triggerLabel = `「${c.from.name.zh}」更多操作`
    returnFocusRef.current =
      [...document.querySelectorAll<HTMLElement>('button')].find(
        (b) => b.getAttribute('aria-label') === triggerLabel,
      ) ?? null
    if (c.kind === 'delete') {
      const snap = makeSnapshot(
        'delete',
        c.from,
        poiIdsOf(c.from.id),
        c.to,
        items.map((t) => t.id),
      )
      void run(
        () =>
          api.poi.deleteType({
            id: c.from.id,
            expectedVersion: c.from.version,
            ...(c.to ? { transferToId: c.to.id } : {}),
          }),
        `已删除「${c.from.name.zh}」，${snap.poiIds.length} 个点位转到「${snap.targetName}」`,
        snap,
      )
    } else {
      const snap = makeSnapshot(
        'merge',
        c.from,
        poiIdsOf(c.from.id),
        c.to,
        items.map((t) => t.id),
      )
      void run(
        () => api.poi.mergeTypes({ fromId: c.from.id, toId: c.to.id }),
        `已把「${c.from.name.zh}」合并到「${c.to.name.zh}」`,
        snap,
      )
    }
  }

  const pickIconFor = (type: PoiType) => {
    iconTarget.current = type
    iconInput.current?.click()
  }
  const onIconFile = (file: File | undefined) => {
    const type = iconTarget.current
    if (!file || !type) return
    const check = validateTypeIconFile(file)
    if (!check.ok) {
      setError(check.problem ?? '图标文件不对')
      return
    }
    void run(
      () => uploadTypeIcon({ id: type.id, file }),
      `已给「${type.name.zh}」换上自定义图标（已统一成单色）`,
    )
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title="点位类型"
        description="类型只有一层，决定终端上怎么分类、用什么图标。删掉或合并类型时，点位会转到你指定的类型（或未分类），操作后可以撤销。"
      >
        <div className="flex max-h-(--zj-layout-dialog) flex-col gap-4 overflow-auto">
          {error && <Notice tone="danger">{error}</Notice>}
          {/* C09：就地撤销行——toast 在弹窗焦点陷阱外、键盘够不着，这里给同通路入口 */}
          {undoNotice && (
            <div
              ref={noticeRowRef}
              className="flex items-center justify-between gap-2 rounded-control bg-surface-raised px-3 py-2"
            >
              <span className="min-w-0 text-small text-text-primary">
                {undoNoticeText(undoNotice)}
              </span>
              <Button
                ref={undoButtonRef}
                variant="secondary"
                size="sm"
                leading={<Undo2 className="size-4" aria-hidden />}
                onClick={() => void undoLast('notice')}
              >
                撤销
              </Button>
            </div>
          )}
          <input
            ref={iconInput}
            type="file"
            accept=".svg,.png,image/svg+xml,image/png"
            className="sr-only"
            aria-label="选择类型图标文件"
            onChange={(e) => {
              onIconFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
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
                dragging={dragIndex === i}
                onDragStart={() => setDragIndex(i)}
                onDrop={() => {
                  if (dragIndex !== null && dragIndex !== i) reorder(moveItem(items, dragIndex, i))
                  setDragIndex(null)
                }}
                onMove={(dir) => reorder(moveBy(items, i, dir))}
                onAskDelete={(to) => setConfirm({ kind: 'delete', from: t, to })}
                onAskMerge={(to) => setConfirm({ kind: 'merge', from: t, to })}
                onUploadIcon={() => pickIconFor(t)}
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
      <Dialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.kind === 'merge' ? '合并类型' : '删除类型'}
        description={
          confirm
            ? confirm.kind === 'merge'
              ? mergeConfirmText(confirm.from, confirm.to)
              : deleteConfirmText(confirm.from, confirm.to?.name.zh ?? '未分类')
            : undefined
        }
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              取消
            </Button>
            <ObjButton variant="danger" onPress={doConfirm}>
              {confirm?.kind === 'merge' ? '合并' : '删除'}
            </ObjButton>
          </div>
        }
      >
        <p className="text-small text-text-secondary">完成后可以在弹窗顶部点「撤销」恢复。</p>
      </Dialog>
    </>
  )
}

function TypeRow({
  type,
  all,
  first,
  last,
  dragging,
  onDragStart,
  onDrop,
  onMove,
  onAskDelete,
  onAskMerge,
  onUploadIcon,
  run,
}: {
  type: PoiType
  all: readonly PoiType[]
  first: boolean
  last: boolean
  dragging: boolean
  onDragStart: () => void
  onDrop: () => void
  onMove: (dir: -1 | 1) => void
  onAskDelete: (to: PoiType | null) => void
  onAskMerge: (to: PoiType) => void
  onUploadIcon: () => void
  run: (fn: () => Promise<unknown>, ok: string) => Promise<void>
}) {
  const [name, setName] = useState(type.name.zh)
  const [pickingIcon, setPickingIcon] = useState(false)
  const others = all.filter((t) => t.id !== type.id)
  const commitName = () => {
    const next = name.trim()
    if (!next || next === type.name.zh) {
      setName(type.name.zh)
      return
    }
    void run(
      () =>
        api.poi.updateType({
          id: type.id,
          expectedVersion: type.version,
          name: { ...type.name, zh: next },
        }),
      '已改名',
    )
  }
  return (
    <li
      className={`flex flex-col gap-2 py-2 ${dragging ? 'opacity-40' : ''}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          draggable
          onDragStart={onDragStart}
          className="flex shrink-0 cursor-grab items-center text-text-muted"
          aria-label={`拖动排序「${type.name.zh}」`}
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-control border border-line-hairline text-text-secondary hover:bg-surface-hover"
          aria-label={`给「${type.name.zh}」换图标`}
          onClick={() => setPickingIcon((v) => !v)}
        >
          {type.icon ? (
            <img src={assetUrl(type.icon.assetId)} alt="" className="size-6 object-contain" />
          ) : type.iconKey ? (
            <IconGlyph name={type.iconKey} />
          ) : (
            <span className="text-caption">无</span>
          )}
        </button>
        <Input
          aria-label="类型名称"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="min-w-0 flex-1"
        />
        <span className="shrink-0 font-mono text-small whitespace-nowrap text-text-muted tabular-nums">
          {type.poiCount} 个
        </span>
        <Menu
          aria-label={`「${type.name.zh}」的更多操作`}
          trigger={
            <IconButton label={`「${type.name.zh}」更多操作`} size="sm">
              <MoreHorizontal className="size-4" aria-hidden />
            </IconButton>
          }
          items={[
            { label: '上移', disabled: first, onSelect: () => onMove(-1) },
            { label: '下移', disabled: last, onSelect: () => onMove(1) },
            { type: 'separator' },
            {
              label: '上传自定义图标（SVG/PNG）',
              icon: <Upload className="size-4" aria-hidden />,
              onSelect: onUploadIcon,
            },
            { type: 'separator' },
            {
              type: 'submenu',
              label: '合并到',
              items: others.map((t) => ({
                label: t.name.zh,
                onSelect: () => onAskMerge(t),
              })),
            },
            {
              type: 'submenu',
              label: '删除并转到',
              items: [
                { label: '未分类', onSelect: () => onAskDelete(null) },
                ...others.map((t) => ({
                  label: t.name.zh,
                  onSelect: () => onAskDelete(t),
                })),
              ],
            },
          ]}
        />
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
    </li>
  )
}
