/**
 * 右栏里的「分类」：一行一个分类（名字、点位数、删除）。点名字就地改名；最上面输入框回车即建。
 * 删除：没有「只属于它」的点位就直接删（空分类可撤销）；有的话只问那些点位怎么办——
 * 移到另一个分类，或者先不分类。同时属于别的分类的点位只摘掉这一条，不问。
 * 分类和图标无关：这里不出现图标。
 */
import { useQueryClient } from '@tanstack/react-query'
import type { Poi, PoiType } from '@zhijing/contract'
import { Dialog, useToast } from '@zhijing/ui'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../api/client.ts'
import { keys } from '../../api/queries.ts'
import { Field, ObjButton, ObjSelect } from '../../objects/components.tsx'
import { toUserMessage } from '../states.tsx'
import { addTypeToCache, onlyInType, poisInType, removeTypeFromCache } from './poi-categories.ts'

export function CategoryManager({
  projectId,
  types,
  pois,
  canEdit,
  onBack,
}: {
  projectId: string
  types: readonly PoiType[]
  pois: readonly Poi[]
  canEdit: boolean
  onBack: () => void
}) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [asking, setAsking] = useState<PoiType | null>(null)
  const [moveTo, setMoveTo] = useState<string>('none')

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of types) m.set(t.id, poisInType(pois, t.id).length)
    return m
  }, [types, pois])

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) }),
      qc.invalidateQueries({ queryKey: keys.pois(projectId) }),
    ])

  const create = async () => {
    const name = draft.trim()
    if (!name || busy) return
    if (types.some((t) => t.name.zh === name)) {
      setDraft('')
      return
    }
    setBusy(true)
    try {
      const created = await api.poi.createType({ projectId, name: { zh: name } })
      addTypeToCache(qc, projectId, created)
      setDraft('')
    } catch (e) {
      toast({ tone: 'danger', title: '分类没建成', description: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  const rename = async () => {
    if (!editing) return
    const type = types.find((t) => t.id === editing.id)
    const name = editing.name.trim()
    setEditing(null)
    if (!type || !name || name === type.name.zh) return
    try {
      await api.poi.updateType({
        id: type.id,
        expectedVersion: type.version,
        name: { ...type.name, zh: name },
      })
      await refresh()
    } catch (e) {
      toast({ tone: 'danger', title: '没改成', description: toUserMessage(e) })
    }
  }

  const remove = async (type: PoiType, transferToId: string | null) => {
    const empty = (counts.get(type.id) ?? 0) === 0
    removeTypeFromCache(qc, projectId, type.id)
    try {
      await api.poi.deleteType({ id: type.id, expectedVersion: type.version, transferToId })
      setAsking(null)
      await refresh()
      toast({
        title: `已删除「${type.name.zh}」`,
        tone: 'success',
        ...(empty
          ? {
              onUndo: () =>
                void api.poi
                  .createType({ projectId, name: type.name, iconKey: type.iconKey })
                  .then((t) => addTypeToCache(qc, projectId, t)),
            }
          : {}),
      })
    } catch (e) {
      await refresh()
      toast({ tone: 'danger', title: '没删掉', description: toUserMessage(e) })
    }
  }

  const askOrDelete = (type: PoiType) => {
    if (onlyInType(pois, type.id).length === 0) {
      void remove(type, null)
      return
    }
    setMoveTo('none')
    setAsking(type)
  }

  const lonely = asking ? onlyInType(pois, asking.id) : []

  return (
    <>
      <div className="zj-sp-side__head">
        <div className="zj-sp-title">
          <button
            type="button"
            className="zj-sp-tool"
            aria-label="回到点位列表"
            data-testid="zj-manager-back"
            onClick={onBack}
          >
            <ArrowLeft aria-hidden />
          </button>
          <h2>分类</h2>
        </div>
        {canEdit && (
          <Field
            label="新分类名称"
            icon={<Plus className="size-4" aria-hidden />}
            placeholder="新分类"
            maxLength={20}
            value={draft}
            disabled={busy}
            data-testid="zj-category-new"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void create()
              }
            }}
          />
        )}
      </div>
      <div className="zj-sp-side__scroll">
        <ul className="zj-sp-list" data-testid="zj-category-list">
          {types.map((t) => (
            <li key={t.id} className="zj-sp-mrow" data-testid="zj-category-row">
              {editing?.id === t.id ? (
                <input
                  className="zj-sp-mrow__input"
                  aria-label="分类名称"
                  // biome-ignore lint/a11y/noAutofocus: 点了名字就是要改它
                  autoFocus
                  maxLength={20}
                  value={editing.name}
                  onChange={(e) => setEditing({ id: t.id, name: e.target.value })}
                  onBlur={() => void rename()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void rename()
                    if (e.key === 'Escape') setEditing(null)
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="zj-sp-mrow__name"
                  disabled={!canEdit}
                  aria-label={`改名：${t.name.zh}`}
                  onClick={() => setEditing({ id: t.id, name: t.name.zh })}
                >
                  {t.name.zh}
                </button>
              )}
              <span className="zj-sp-count">{counts.get(t.id) ?? 0}</span>
              {canEdit && (
                <button
                  type="button"
                  className="zj-sp-del"
                  aria-label={`删除分类 ${t.name.zh}`}
                  data-testid="zj-category-delete"
                  onClick={() => askOrDelete(t)}
                >
                  <Trash2 aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
      <Dialog
        open={Boolean(asking)}
        onOpenChange={(open) => !open && setAsking(null)}
        title={asking ? `删除「${asking.name.zh}」` : ''}
        description={`${lonely.length} 个点位只在这个分类里`}
        footer={
          asking ? (
            <>
              <ObjButton
                variant="danger"
                data-testid="zj-category-delete-confirm"
                onPress={() => void remove(asking, moveTo === 'none' ? null : moveTo)}
              >
                删除分类
              </ObjButton>
              <ObjButton variant="secondary" onPress={() => setAsking(null)}>
                留着
              </ObjButton>
            </>
          ) : null
        }
      >
        <div className="flex flex-col gap-4">
          <ul className="zj-sp-chips" aria-label="这些点位">
            {lonely.slice(0, 12).map((p) => (
              <li key={p.id} className="zj-sp-tag">
                {p.name.zh}
              </li>
            ))}
            {lonely.length > 12 && <li className="zj-sp-tag">+{lonely.length - 12}</li>}
          </ul>
          <ObjSelect
            label="这些点位改到"
            value={moveTo}
            onValueChange={setMoveTo}
            items={[
              { value: 'none', label: '不分类' },
              ...types
                .filter((t) => t.id !== asking?.id)
                .map((t) => ({ value: t.id, label: `改到「${t.name.zh}」` })),
            ]}
          />
        </div>
      </Dialog>
    </>
  )
}
