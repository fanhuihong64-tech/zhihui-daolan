import { useQueryClient } from '@tanstack/react-query'
import type { PoiType, ProjectLanguage } from '@zhijing/contract'
import { languageLabel } from '@zhijing/core'
import { icon } from '@zhijing/ui'
import { CircleAlert, CircleCheck, Languages, LoaderCircle } from 'lucide-react'
import { type KeyboardEvent, useEffect, useMemo, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { keys, usePoiIcons, usePoiTypes } from '../../api/queries.ts'
import { ObjButton, Panel } from '../../objects/components.tsx'
import { IconGlyph, IconOverridesContext } from '../space-editor/icon-glyph.tsx'
import { iconOverridesOf } from '../space-editor/icon-manager.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import {
  afterSaveFailure,
  editableNameLangs,
  enabledLanguageCount,
  hasOtherLanguage,
  missingNameCount,
  type NameCellStatus,
  nameWith,
  shouldSaveName,
  type TypeNameLang,
} from './type-names-logic.ts'
import './type-names.css'

type SaveName = (type: PoiType, lang: TypeNameLang, draft: string) => Promise<void>

/** 名称字段里这一语种现在存的值（契约允许任意已启用语种；没填或已删为 null 时为空） */
const nameValueOf = (type: PoiType, lang: string) => {
  const value = type.name[lang]
  return typeof value === 'string' ? value : ''
}

/**
 * 类型名称（二期 2C）：一行一个类型，左图标 + 中文名只读，右每语种一个凹槽。
 * 空凹槽就是缺译；失焦即存，状态只在格子上用边框与记号说，不弹提示。
 */
export function TypeNamesPanel({
  types,
  pending,
  error,
  onRetry,
  languages,
  canEdit,
  canAddLanguage,
  onAddLanguage,
  onSave,
}: {
  types: readonly PoiType[]
  pending?: boolean
  error?: unknown
  onRetry?: () => void
  languages: readonly ProjectLanguage[]
  canEdit: boolean
  canAddLanguage: boolean
  onAddLanguage: () => void
  onSave: SaveName
}) {
  const langs = useMemo(() => editableNameLangs(languages), [languages])
  const many = useMemo(() => enabledLanguageCount(languages) >= 4, [languages])
  // 无字测试（?notext=1）：遮掉说明性文字，类型名、语种标签与可编辑格保留
  const notext =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('notext') === '1'
  const panelClass = notext ? 'zj-type-names zj-type-names--notext' : 'zj-type-names'
  const missing = missingNameCount(types, langs)
  const otherLanguage = hasOtherLanguage(languages)

  if (pending) {
    return (
      <Panel title="类型名称" className={panelClass}>
        <RowsSkeleton rows={3} />
      </Panel>
    )
  }
  if (error) {
    return (
      <Panel title="类型名称" className={panelClass}>
        <LoadError error={error} onRetry={() => onRetry?.()} />
      </Panel>
    )
  }
  if (!otherLanguage) {
    return (
      <Panel title="类型名称" className={panelClass}>
        <div className="zj-type-names__empty">
          <p>现在只启用中文</p>
          {canAddLanguage && (
            <ObjButton variant="secondary" onPress={onAddLanguage}>
              <Languages {...icon} aria-hidden />
              添加语种
            </ObjButton>
          )}
        </div>
      </Panel>
    )
  }
  // 没有点位类型时不占地方（类型在空间编辑器的「类型管理」里建）
  if (!types.length) return null

  return (
    <Panel
      title="类型名称"
      className={panelClass}
      meta={
        langs.length > 0 ? (
          <span className="zj-type-names__langs">
            {langs.map((lang) => languageLabel(lang)).join(' · ')}
          </span>
        ) : undefined
      }
      action={
        missing > 0 ? (
          <span className="zj-type-names__missing">
            缺 <strong className="font-mono">{missing}</strong> 个
          </span>
        ) : undefined
      }
    >
      {!many && (
        <div className="zj-type-names__head" aria-hidden>
          <div className="zj-type-names__id">
            <span className="zj-type-names__glyph" />
            <span>类型</span>
          </div>
          {langs.length > 0 && (
            <div className="zj-type-names__cells">
              {langs.map((lang) => (
                <span key={lang}>{languageLabel(lang)}</span>
              ))}
            </div>
          )}
        </div>
      )}
      <ul className="zj-type-names__list" data-many={many ? '' : undefined}>
        {types.map((type) => (
          <li key={type.id} className="zj-type-names__row" data-type-row={type.id}>
            <div className="zj-type-names__id">
              <span className="zj-type-names__glyph" aria-hidden>
                {type.icon ? (
                  <img src={assetUrl(type.icon.assetId)} alt="" />
                ) : type.iconKey ? (
                  <IconGlyph name={type.iconKey} />
                ) : null}
              </span>
              <span className="zj-type-names__zh" title={type.name.zh}>
                {type.name.zh}
              </span>
            </div>
            {langs.length > 0 && (
              <div className="zj-type-names__cells">
                {langs.map((lang) =>
                  canEdit ? (
                    <NameCell
                      key={lang}
                      type={type}
                      lang={lang}
                      label={languageLabel(lang)}
                      onSave={onSave}
                    />
                  ) : (
                    <ReadonlyName key={lang} type={type} lang={lang} label={languageLabel(lang)} />
                  ),
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  )
}

/** 有权限：凹槽 + 输入，失焦存；Enter 跳下一行同语种格 */
function NameCell({
  type,
  lang,
  label,
  onSave,
}: {
  type: PoiType
  lang: TypeNameLang
  label: string
  onSave: SaveName
}) {
  const saved = nameValueOf(type, lang)
  const [draft, setDraft] = useState(saved)
  const [status, setStatus] = useState<NameCellStatus>('idle')
  // 服务端值变了（别处改名、保存成功后刷新）同步回来
  useEffect(() => {
    setDraft(saved)
  }, [saved])

  const set = (value: string) => {
    setDraft(value)
    if (status !== 'idle') setStatus('idle')
  }

  const commit = async () => {
    if (!shouldSaveName(saved, draft)) {
      setDraft(saved)
      setStatus('idle')
      return
    }
    setStatus('saving')
    try {
      await onSave(type, lang, draft)
      setDraft(draft.trim())
      setStatus('saved')
    } catch {
      const next = afterSaveFailure(saved)
      setDraft(next.value)
      setStatus(next.status)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const row = event.currentTarget.closest<HTMLElement>('[data-type-row]')
    const next = row?.nextElementSibling?.querySelector<HTMLInputElement>(
      `input[data-name-lang="${lang}"]`,
    )
    if (next) next.focus()
    else event.currentTarget.blur()
  }

  return (
    <label
      className="zj-type-name-cell"
      data-filled={draft.trim() ? '' : undefined}
      data-status={status === 'idle' ? undefined : status}
    >
      <span className="zj-type-name-cell__lang">{label}</span>
      <input
        className="zj-type-name-cell__input"
        data-name-lang={lang}
        aria-label={`${type.name.zh} ${label}`}
        value={draft}
        onChange={(event) => set(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={onKeyDown}
      />
      {status !== 'idle' && (
        <span className="zj-type-name-cell__mark" data-status={status} aria-hidden>
          {status === 'saving' ? (
            <LoaderCircle {...icon} />
          ) : status === 'saved' ? (
            <CircleCheck {...icon} />
          ) : (
            <CircleAlert {...icon} />
          )}
        </span>
      )}
      <span className="sr-only" role="status">
        {status === 'saving'
          ? '保存中'
          : status === 'saved'
            ? '已保存'
            : status === 'error'
              ? '保存失败'
              : ''}
      </span>
    </label>
  )
}

/** 没有编辑权限：纸面上的只读值，不给「放这里」的凹槽暗示；语种多时卡里自带小标签 */
function ReadonlyName({ type, lang, label }: { type: PoiType; lang: TypeNameLang; label: string }) {
  const value = nameValueOf(type, lang)
  return (
    <span className="zj-type-names__value-cell">
      <span className="zj-type-name-cell__lang">{label}</span>
      <span className="zj-type-names__value" data-empty={value ? undefined : ''}>
        {value || '—'}
      </span>
    </span>
  )
}

/** 查询、保存与图标覆盖都由这里接上；面板本身只摆数据，方便单测 */
export function TypeNamesBlock({
  projectId,
  languages,
  canEdit,
  canAddLanguage,
  onAddLanguage,
}: {
  projectId: string
  languages: readonly ProjectLanguage[]
  canEdit: boolean
  canAddLanguage: boolean
  onAddLanguage: () => void
}) {
  const types = usePoiTypes(projectId)
  const icons = usePoiIcons(projectId)
  const qc = useQueryClient()
  const overrides = useMemo(() => iconOverridesOf(icons.data), [icons.data])

  const save: SaveName = async (type, lang, draft) => {
    // 同一页刚存过别的格子时，缓存里是较新的版本与整包 name
    const newest = qc
      .getQueryData<PoiType[]>(keys.poiTypes(projectId))
      ?.find((t) => t.id === type.id)
    const base = newest ?? type
    try {
      await api.poi.updateType({
        id: type.id,
        expectedVersion: base.version,
        name: nameWith(base.name, lang, draft),
      })
    } finally {
      // 成功与失败都刷新：失败时格子退回的值以服务端为准
      void qc.invalidateQueries({ queryKey: keys.poiTypes(projectId) })
    }
  }

  return (
    <IconOverridesContext.Provider value={overrides}>
      <TypeNamesPanel
        types={types.data ?? []}
        pending={types.isPending}
        error={types.isError ? types.error : undefined}
        onRetry={() => void types.refetch()}
        languages={languages}
        canEdit={canEdit}
        canAddLanguage={canAddLanguage}
        onAddLanguage={onAddLanguage}
        onSave={save}
      />
    </IconOverridesContext.Provider>
  )
}
