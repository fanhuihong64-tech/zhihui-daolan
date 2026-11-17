/**
 * 点位编辑里的「分类」下拉：凹槽形的触发件里摆着已选分类的小标签（可点 × 去掉），
 * 点开是本项目全部分类的勾选列表，最上面一个输入框——打字回车就建好并勾上。
 * 新建的分类立刻写进同一份缓存（addTypeToCache），列表筛选、大屏预览同时看得到。
 */
import { useQueryClient } from '@tanstack/react-query'
import type { PoiType } from '@zhijing/contract'
import { Popover, useToast } from '@zhijing/ui'
import { Check, ChevronDown, Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { Field } from '../../objects/components.tsx'
import { toUserMessage } from '../states.tsx'
import { addTypeToCache } from './poi-categories.ts'

export function CategoryPicker({
  projectId,
  types,
  value,
  onChange,
  canCreate = true,
}: {
  projectId: string
  types: readonly PoiType[]
  value: readonly string[]
  onChange: (ids: string[]) => void
  canCreate?: boolean
}) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const picked = value
    .map((id) => types.find((t) => t.id === id))
    .filter((t): t is PoiType => Boolean(t))

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])

  const create = async () => {
    const name = draft.trim()
    if (!name || busy) return
    const same = types.find((t) => t.name.zh === name)
    if (same) {
      if (!value.includes(same.id)) onChange([...value, same.id])
      setDraft('')
      return
    }
    setBusy(true)
    try {
      const created = await api.poi.createType({ projectId, name: { zh: name } })
      addTypeToCache(qc, projectId, created)
      onChange([...value, created.id])
      setDraft('')
      input.current?.focus()
    } catch (e) {
      toast({ tone: 'danger', title: '分类没建成', description: toUserMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  const trigger = (
    <div
      role="combobox"
      tabIndex={0}
      aria-expanded={open}
      aria-haspopup="listbox"
      aria-label="分类"
      className="zj-sp-pick"
      data-filled={picked.length ? '' : undefined}
      data-testid="zj-poi-category-trigger"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
          e.preventDefault()
          setOpen(true)
        }
      }}
    >
      {picked.length === 0 && <span className="zj-sp-pick__empty">未分类</span>}
      {picked.map((t) => (
        <span key={t.id} className="zj-sp-tag" data-testid="zj-poi-category-tag">
          {t.name.zh}
          <button
            type="button"
            aria-label={`去掉分类 ${t.name.zh}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              toggle(t.id)
            }}
          >
            <X aria-hidden />
          </button>
        </span>
      ))}
      <ChevronDown className="zj-sp-pick__chevron" aria-hidden />
    </div>
  )

  return (
    <Popover
      trigger={trigger}
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) window.setTimeout(() => input.current?.focus(), 0)
      }}
      className="w-auto p-2"
    >
      <div className="flex flex-col gap-2">
        {canCreate && (
          <Field
            ref={input}
            label="新分类名称"
            icon={<Plus className="size-4" aria-hidden />}
            placeholder="新分类"
            maxLength={20}
            value={draft}
            disabled={busy}
            data-testid="zj-poi-category-new"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void create()
              }
            }}
          />
        )}
        <div className="zj-sp-options" role="listbox" aria-multiselectable aria-label="分类">
          {types.map((t) => {
            const on = value.includes(t.id)
            return (
              <button
                key={t.id}
                type="button"
                role="option"
                aria-selected={on}
                aria-checked={on}
                className="zj-sp-option"
                data-testid="zj-poi-category-option"
                onClick={() => toggle(t.id)}
              >
                <span className="zj-sp-option__box" aria-hidden>
                  {on && <Check strokeWidth={2.5} />}
                </span>
                <span className="zj-sp-option__name">{t.name.zh}</span>
              </button>
            )
          })}
        </div>
      </div>
    </Popover>
  )
}
