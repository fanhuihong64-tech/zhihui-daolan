import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { DeviceSlot, Poi, PoiIconKey, Space } from '@zhijing/contract'
import { POI_ICON_KEYS } from '@zhijing/contract'
import { mergePoiBlocks } from '@zhijing/core'
import {
  Badge,
  Button,
  cx,
  Field,
  focusRing,
  Input,
  icon,
  Notice,
  RadioGroup,
  Select,
  Switch,
  Tooltip,
  useToast,
} from '@zhijing/ui'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { keys, usePoiTypes } from '../../api/queries.ts'
import { ObjButton } from '../../objects/components.tsx'
import { HEADING_OPTIONS, PositionMap } from '../devices/position-map.tsx'
import { toUserMessage } from '../states.tsx'
import { dayChipClass, parseTimeInput } from './display-panel-logic.ts'
import { moveBy, moveItem } from './drag-sort.ts'
import { IconGlyph } from './icon-glyph.tsx'
import type { Pixel } from './map-shared.ts'
import { POI_ICON_LABELS } from './markers.ts'
import { RENAME_REASON, renameSpaceInput, SPACE_NAME_MAX } from './space-tree-logic.ts'
import { type EditorActions, type PoiPatch, uploadBasemap, useBasemaps } from './use-editor.ts'

type PoiConflicts = Awaited<ReturnType<typeof api.poi.check>>

export const LEVEL_OPTIONS = [
  { value: 'far', label: '远处就显示', description: '主要景点、出入口' },
  { value: 'mid', label: '放大一级后显示', description: '次要点位，远处会挤在一起时用' },
  { value: 'near', label: '贴近才显示', description: '厕所、垃圾桶一类的设施' },
] as const

/** 21 枚图标的选择格：方向键可在格子间移动（原生单选组） */
export function IconPicker({
  value,
  onChange,
  disabled,
}: {
  value: PoiIconKey | null
  onChange: (key: PoiIconKey) => void
  disabled?: boolean
}) {
  const name = useId()
  return (
    <fieldset className="m-0 grid grid-cols-7 gap-1 border-0 p-0" disabled={disabled}>
      <legend className="sr-only">图标</legend>
      {POI_ICON_KEYS.map((key) => (
        <Tooltip key={key} content={POI_ICON_LABELS[key]}>
          <label
            className={cx(
              'flex aspect-square cursor-pointer items-center justify-center rounded-control border text-text-secondary transition-colors has-focus-visible:outline-2 has-focus-visible:outline-(--zj-focus-ring)',
              value === key
                ? 'border-accent-secondary bg-(--zj-map-marker-selected-fill) text-(--zj-map-poi-ring)'
                : 'border-line-hairline hover:bg-surface-hover hover:text-text-primary',
            )}
          >
            <input
              type="radio"
              name={name}
              value={key}
              checked={value === key}
              onChange={() => onChange(key)}
              className="sr-only"
              aria-label={POI_ICON_LABELS[key]}
            />
            <IconGlyph name={key} />
          </label>
        </Tooltip>
      ))}
    </fieldset>
  )
}

function Conflicts({ conflicts }: { conflicts: PoiConflicts | null }) {
  if (!conflicts) return null
  const { duplicates, tooClose } = conflicts
  if (!duplicates.length && !tooClose.length) return null
  return (
    <Notice tone="warning">
      {duplicates.length > 0 && (
        <span className="block">
          可能重复：{duplicates.map((d) => `「${d.name}」`).join('、')}
          {duplicates.some((d) => d.reason === 'alias') ? '（别名相同）' : '（名称相同）'}
        </span>
      )}
      {tooClose.length > 0 && (
        <span className="block">
          离「{tooClose[0]?.name}」只有{' '}
          <span className="font-mono tabular-nums">{tooClose[0]?.distancePx}</span>{' '}
          像素，远处会互相压住；可以把其中一个设为「放大一级后显示」
        </span>
      )}
    </Notice>
  )
}

/** 名称、位置变化后查一次重复与过近（规则版，0.3 秒防抖） */
function useConflicts(
  spaceId: string,
  name: string,
  pixel: Pixel,
  level: Poi['displayLevel'],
  excludeId?: string,
) {
  const [result, setResult] = useState<PoiConflicts | null>(null)
  useEffect(() => {
    if (!name.trim()) {
      setResult(null)
      return
    }
    const t = setTimeout(() => {
      api.poi
        .check({ spaceId, name, pixel, displayLevel: level, ...(excludeId ? { excludeId } : {}) })
        .then(setResult)
        .catch(() => setResult(null))
    }, 300)
    return () => clearTimeout(t)
  }, [spaceId, name, pixel.x, pixel.y, level, excludeId])
  return result
}

/**
 * 编号预览（只在新建时给个样子）：取名称里的拉丁字母与数字首字，中文的拼音首字母由服务端生成。
 * 这里不带拼音库，免得后台包变大；没有拉丁字母时显示通用示例。
 */
function codePreview(name: string) {
  return /\p{Script=Han}/u.test(name)
    ? ''
    : name
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
        .map((w) => (/^\d+$/.test(w) ? w : w[0]))
        .join('')
        .toUpperCase()
}

/** 新建或编辑一个点位。新建时 poi 为空、pixel 为落点位置 */
export function PoiForm({
  spaceId,
  projectId,
  poi,
  pixel,
  initialName,
  actions,
  compact,
  onDone,
  onNameDraft,
}: {
  spaceId: string
  projectId?: string
  poi: Poi | null
  pixel: Pixel
  initialName?: string
  actions: EditorActions
  /** 手机：只改名称、图标、可见档与显示状态（三态，含临时关闭） */
  compact?: boolean
  onDone: (created?: Poi) => void
  /** 实时预览（R01）：名称输入即上报草稿，不等保存 */
  onNameDraft?: (name: string) => void
}) {
  const toast = useToast()
  const [zh, setZh] = useState(poi?.name.zh ?? initialName ?? '')
  const [en, setEn] = useState(poi?.name.en ?? '')
  const [code, setCode] = useState(poi?.code ?? '')
  const [aliases, setAliases] = useState((poi?.aliases ?? []).join('、'))
  const [tags, setTags] = useState((poi?.tags ?? []).join('、'))
  const [iconKey, setIconKey] = useState<PoiIconKey | null>(poi?.iconKey ?? null)
  const [level, setLevel] = useState<Poi['displayLevel']>(poi?.displayLevel ?? 'far')
  // R20：compact 也用三态 status——原来用布尔「终端显示」保存，临时关闭会被压成不显示
  const [status, setStatus] = useState<Poi['status']>(poi?.status ?? 'active')
  const [label, setLabel] = useState(poi?.labelVisible ?? true)
  useEffect(() => {
    onNameDraft?.(zh)
  }, [zh, onNameDraft])
  const [error, setError] = useState<string | null>(null)
  const conflicts = useConflicts(spaceId, zh, poi?.pixel ?? pixel, level, poi?.id)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [])

  // 类型：打字即建——输入已有类型名就选中，输入新名保存时顺手建
  const typesQuery = usePoiTypes(compact ? undefined : projectId)
  const typeItems = typesQuery.data ?? []
  const [typeId, setTypeId] = useState<string | null | undefined>(undefined)
  const [typeText, setTypeText] = useState('')
  useEffect(() => {
    if (typeId !== undefined || !poi) return
    const current = typeItems.find((t) => t.id === poi.typeId)
    if (current) setTypeText(current.name.zh)
  }, [typeId, poi, typeItems])
  const typeSuggestions = typeItems.filter(
    (t) => !typeText.trim() || t.name.zh.includes(typeText.trim()),
  )
  const typeExact = typeItems.find((t) => t.name.zh === typeText.trim())

  const save = async () => {
    if (!zh.trim()) {
      setError('名称必填')
      return
    }
    // 类型定版：点过建议或输入了已有名→用它；输入了新名→先建类型；编辑时清空→未分类
    let resolvedTypeId: string | null | undefined
    if (!compact) {
      if (typeId !== undefined) resolvedTypeId = typeId
      else if (typeExact) resolvedTypeId = typeExact.id
      else if (typeText.trim() && projectId) {
        try {
          const createdType = await api.poi.createType({
            projectId,
            name: { zh: typeText.trim() },
          })
          resolvedTypeId = createdType.id
          setTypeId(createdType.id)
        } catch (e) {
          setError(toUserMessage(e))
          return
        }
      } else if (poi && typeText.trim() === '') resolvedTypeId = null
    }
    const patch: PoiPatch = {
      name: { zh: zh.trim(), ...(en.trim() ? { en: en.trim() } : {}) },
      iconKey,
      ...(compact
        ? {
            displayLevel: level,
            status,
            labelVisible: label,
          }
        : {
            // 新建时编号留空 = 让系统按名称拼音首字母生成；改的时候清空 = 不要编号
            ...(code.trim() ? { code: code.trim() } : poi ? { code: null } : {}),
            aliases: aliases
              .split(/[、,，/／\n]+/)
              .map((a) => a.trim())
              .filter(Boolean),
            tags: tags
              .split(/[、,，/／\n]+/)
              .map((a) => a.trim())
              .filter(Boolean),
            ...(resolvedTypeId !== undefined ? { typeId: resolvedTypeId } : {}),
          }),
    }
    try {
      if (poi) {
        await actions.update(poi, patch)
        toast.toast({ title: `已保存「${zh.trim()}」`, tone: 'success' })
        onDone()
      } else {
        const created = await actions.create({ ...patch, name: patch.name as Poi['name'], pixel })
        toast.toast({ title: `已新建「${zh.trim()}」`, tone: 'success' })
        onDone(created)
      }
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      aria-label={poi ? '点位属性' : '新点位'}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <Field label="名称" error={error ?? undefined}>
        <Input
          ref={first}
          value={zh}
          onChange={(e) => setZh(e.target.value)}
          placeholder="底图上印着的名称"
        />
      </Field>
      {!compact && (
        <Field label="英文名" optional>
          <Input value={en} onChange={(e) => setEn(e.target.value)} />
        </Field>
      )}
      <Conflicts conflicts={conflicts} />
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">图标</span>
        <IconPicker value={iconKey} onChange={setIconKey} />
      </div>
      {!compact && (
        <Field
          label="编号"
          optional
          hint={poi ? '同一空间内唯一；终端里输编号也能搜到' : '留空就按名称拼音首字母自动生成'}
        >
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={
              poi
                ? ''
                : codePreview(zh)
                  ? `将生成 ${codePreview(zh)}`
                  : '保存时按名称自动生成，如 韶山广场 → SSGC'
            }
            className="font-mono"
          />
        </Field>
      )}
      {!compact && (
        <details
          className="group rounded-control border border-line-hairline"
          open={aliases !== ''}
        >
          <summary className="flex h-(--zj-control-lg) cursor-pointer list-none items-center justify-between px-3 text-small text-text-secondary">
            搜索别名（选填）
            <ChevronDown
              {...icon}
              aria-hidden
              className="transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="flex flex-col gap-2 px-3 pb-3">
            <p className="text-caption text-text-muted">
              游客在终端搜这些词也能找到这个点，例如：毛主席故居 /
              故居。名称、编号和拼音已自动加上，不用再填。
            </p>
            <Input
              aria-label="搜索别名"
              value={aliases}
              placeholder="俗称、旧称、简称，用顿号或斜杠隔开"
              onChange={(e) => setAliases(e.target.value)}
            />
            {poi && poi.searchTerms.length > 0 && (
              <p
                className="flex flex-wrap items-center gap-1 text-caption text-text-muted"
                data-testid="auto-terms"
              >
                已自动加上：
                {poi.searchTerms.map((t) => (
                  <span
                    key={t}
                    className="rounded-round bg-surface-hover px-2 py-1 text-text-secondary"
                  >
                    {t}
                  </span>
                ))}
              </p>
            )}
          </div>
        </details>
      )}
      {!compact && (
        <div className="flex flex-col gap-2">
          <Field label="类型" optional hint="选已有的，或直接输入新类型名——保存时自动建好">
            <Input
              aria-label="点位类型"
              value={typeText}
              onChange={(e) => {
                setTypeText(e.target.value)
                setTypeId(undefined)
              }}
              placeholder="如 景点、卫生间、停车场"
            />
          </Field>
          {poi?.typeUnconfirmed && typeId === undefined && (
            <Notice tone="warning">这个类型是按名称猜的，确认无误或改一个，保存后不再提醒。</Notice>
          )}
          <div className="flex flex-wrap gap-1">
            {typeSuggestions.slice(0, 8).map((t) => (
              <button
                key={t.id}
                type="button"
                className={cx(
                  'rounded-round px-2 py-1 text-caption transition-colors',
                  (typeId ?? typeExact?.id) === t.id
                    ? 'bg-(--zj-map-marker-selected-fill) text-text-primary'
                    : 'bg-surface-hover text-text-secondary hover:text-text-primary',
                )}
                onClick={() => {
                  setTypeId(t.id)
                  setTypeText(t.name.zh)
                }}
              >
                {t.name.zh}
              </button>
            ))}
            {poi && (
              <button
                type="button"
                className={cx(
                  'rounded-round px-2 py-1 text-caption transition-colors',
                  typeId === null
                    ? 'bg-(--zj-map-marker-selected-fill) text-text-primary'
                    : 'bg-surface-hover text-text-secondary hover:text-text-primary',
                )}
                onClick={() => {
                  setTypeId(null)
                  setTypeText('')
                }}
              >
                未分类
              </button>
            )}
            {typeText.trim() && !typeExact && (
              <span className="px-1 py-1 text-caption text-text-muted">
                保存时新建类型「{typeText.trim()}」
              </span>
            )}
          </div>
        </div>
      )}
      {!compact && (
        <Field label="标签" optional hint="主题、线路这类横向分组，一个点位可以挂多个">
          <Input
            aria-label="点位标签"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="如 亲子线路、必看，用顿号隔开"
          />
        </Field>
      )}
      {compact && (
        <>
          <div className="flex flex-col gap-2">
            <span className="text-small text-text-secondary">可见层级</span>
            <RadioGroup
              aria-label="可见层级"
              value={level}
              onValueChange={(v) => setLevel(v as Poi['displayLevel'])}
              options={LEVEL_OPTIONS.map((o) => ({ ...o }))}
            />
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-small text-text-secondary">终端上怎么显示</span>
            <RadioGroup
              aria-label="显示状态"
              value={status}
              onValueChange={(v) => setStatus(v as Poi['status'])}
              options={[
                { value: 'active', label: '正常显示' },
                { value: 'closed', label: '临时关闭', description: '大屏上变灰，并写明关闭原因' },
                { value: 'hidden', label: '不显示', description: '终端完全不出现，后台仍可编辑' },
              ]}
            />
          </div>
          <Switch
            label="显示地图标签"
            description="底图上已经印着这个地名时关掉，免得重复"
            checked={label}
            onCheckedChange={setLabel}
          />
        </>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={actions.busy}>
          {poi ? '保存' : '放下点位'}
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone()}>
          {poi ? '关闭' : '取消'}
        </Button>
      </div>
    </form>
  )
}

const DAY_LABELS = ['日', '一', '二', '三', '四', '五', '六']

/**
 * 开放时间输入（B09）：自有 24 小时制 HH:MM 文本输入，不用原生 type=time——
 * 原生控件按浏览器区域显示 12 小时制（「09:00 A」「05:00 P」），窄屏还会把
 * 17:00 截显示成「05:00」。输入过程只存文本，失焦/回车时经 parseTimeInput
 * 归一后才写回；非法值不落状态，恢复上一个有效值并给出提示。
 */
function TimeInput({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (next: string) => void
}) {
  const [text, setText] = useState(value)
  const [invalid, setInvalid] = useState(false)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(value)
  }, [value])
  const commit = () => {
    const parsed = parseTimeInput(text)
    if (parsed) {
      setInvalid(false)
      setText(parsed)
      if (parsed !== value) onChange(parsed)
    } else {
      setInvalid(true)
      setText(value)
    }
  }
  return (
    <div className="flex min-w-24 flex-1 flex-col gap-1">
      <Input
        aria-label={label}
        value={text}
        inputMode="numeric"
        placeholder="17:00"
        aria-invalid={invalid || undefined}
        className="font-mono tabular-nums"
        onFocus={() => {
          focused.current = true
        }}
        onChange={(e) => {
          setText(e.target.value)
          setInvalid(false)
        }}
        onBlur={() => {
          focused.current = false
          commit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
      {invalid && (
        <span className="text-caption text-status-danger">
          时间不对，已恢复为 {value}（请用 24 小时制，如 17:00）
        </span>
      )}
    </div>
  )
}

/** 「显示」页签：是否显示、开放时间、临时关闭（关闭后大屏变灰并显示原因） */
export function PoiDisplayPanel({
  poi,
  actions,
  onStatusDraft,
}: {
  poi: Poi
  actions: EditorActions
  /** 实时预览（R01）：状态/关闭原因输入即上报草稿 */
  onStatusDraft?: (draft: { status: Poi['status']; closedReason: string }) => void
}) {
  const toast = useToast()
  const [status, setStatus] = useState<Poi['status']>(poi.status)
  const [reason, setReason] = useState(poi.closedReason?.zh ?? '')
  const [level, setLevel] = useState<Poi['displayLevel']>(poi.displayLevel)
  const [label, setLabel] = useState(poi.labelVisible)
  const [hours, setHours] = useState<NonNullable<Poi['openHours']>>(poi.openHours ?? [])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    onStatusDraft?.({ status, closedReason: reason })
  }, [status, reason, onStatusDraft])

  const save = async () => {
    try {
      await actions.update(poi, {
        status,
        closedReason: status === 'closed' && reason.trim() ? { zh: reason.trim() } : null,
        openHours: hours.length ? hours : null,
        displayLevel: level,
        labelVisible: label,
      })
      toast.toast({ title: '显示设置已保存', tone: 'success' })
    } catch (e) {
      setError(toUserMessage(e))
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      aria-label="点位显示设置"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">终端上怎么显示</span>
        <RadioGroup
          aria-label="显示状态"
          value={status}
          onValueChange={(v) => setStatus(v as Poi['status'])}
          options={[
            { value: 'active', label: '正常显示', description: '游客能看、能导航' },
            { value: 'closed', label: '临时关闭', description: '大屏上变灰，并写明关闭原因' },
            { value: 'hidden', label: '不显示', description: '终端完全不出现，后台仍可编辑' },
          ]}
        />
      </div>
      {status === 'closed' && (
        <Field label="关闭原因" hint="会原样显示在大屏上，如「设备检修」">
          <Input
            aria-label="关闭原因"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="如 设备检修，暂停开放"
          />
        </Field>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">开放时间（选填）</span>
        {hours.map((rule, i) => (
          <div
            key={i}
            className="flex flex-col gap-2 rounded-control border border-line-hairline p-2"
          >
            <div className="flex flex-wrap gap-1">
              {DAY_LABELS.map((d, day) => (
                <button
                  key={day}
                  type="button"
                  aria-pressed={rule.days.includes(day)}
                  className={cx(
                    'rounded-round px-2 py-1 text-caption transition-colors',
                    // R27：选中态用令牌色（石青浅底 + 主文字色，对比度 ≥4.5:1），不用地图选中填充
                    dayChipClass(rule.days.includes(day)),
                  )}
                  onClick={() =>
                    setHours((prev) =>
                      prev.map((r, j) =>
                        j === i
                          ? {
                              ...r,
                              days: r.days.includes(day)
                                ? r.days.filter((x) => x !== day)
                                : [...r.days, day].sort(),
                            }
                          : r,
                      ),
                    )
                  }
                >
                  周{d}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <TimeInput
                label="开始时间"
                value={rule.open}
                onChange={(v) =>
                  setHours((prev) => prev.map((r, j) => (j === i ? { ...r, open: v } : r)))
                }
              />
              <span className="text-text-muted">至</span>
              <TimeInput
                label="结束时间"
                value={rule.close}
                onChange={(v) =>
                  setHours((prev) => prev.map((r, j) => (j === i ? { ...r, close: v } : r)))
                }
              />
              <Button
                type="button"
                variant="ghost"
                onClick={() => setHours((prev) => prev.filter((_, j) => j !== i))}
              >
                <Trash2 {...icon} aria-hidden />
                删除
              </Button>
            </div>
          </div>
        ))}
        <Button
          type="button"
          variant="ghost"
          onClick={() =>
            setHours((prev) => [
              ...prev,
              { days: [1, 2, 3, 4, 5, 6, 0], open: '09:00', close: '17:00' },
            ])
          }
        >
          <Plus {...icon} aria-hidden />
          加一条开放时间
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">可见层级</span>
        <RadioGroup
          aria-label="可见层级"
          value={level}
          onValueChange={(v) => setLevel(v as Poi['displayLevel'])}
          options={LEVEL_OPTIONS.map((o) => ({ ...o }))}
        />
      </div>
      <Switch
        label="显示地图标签"
        description="底图上已经印着这个地名时关掉，免得重复"
        checked={label}
        onCheckedChange={setLabel}
      />
      {error && <Notice tone="danger">{error}</Notice>}
      <div>
        <Button type="submit" variant="primary" disabled={actions.busy}>
          保存
        </Button>
      </div>
    </form>
  )
}

/** 「导航」页签：位置只读信息（改位置在图上拖，路线在路网页签连） */
export function PoiNavPanel({ poi }: { poi: Poi }) {
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-3 gap-y-2 text-small">
        <dt className="text-text-muted">底图位置</dt>
        <dd className="col-span-2 font-mono tabular-nums text-text-primary">
          {Math.round(poi.pixel.x)}, {Math.round(poi.pixel.y)}
        </dd>
        <dt className="text-text-muted">楼层</dt>
        <dd className="col-span-2 text-text-primary">{poi.floor}</dd>
        <dt className="text-text-muted">经纬度</dt>
        <dd className="col-span-2 text-text-primary">
          {poi.geo ? (
            <span className="font-mono tabular-nums">
              {poi.geo.lng.toFixed(6)}, {poi.geo.lat.toFixed(6)}
            </span>
          ) : (
            <span className="text-text-muted">空间未配准</span>
          )}
        </dd>
      </dl>
      <p className="text-small text-text-secondary">
        改位置：在底图上直接拖动这个点位。给游客带路的路线在「路网」里连到这个点位上，
        经纬度在底图配准完成后由系统统一算出，不用逐个点位填。
      </p>
    </div>
  )
}

/**
 * 「内容」页签顶部的顺序条：文字、图集、每项图片/视频、讲解音频是一条可排的内容流。
 * R25 合并逻辑不在本文件里实现：用 @zhijing/core 的纯函数 mergePoiBlocks（可单测）——
 * 打开时把存过的顺序与当前媒体列表合并（已存相对次序保留、新挂媒体自动进顺序、
 * 已移除媒体的残项剔除、新图片进图集块）；本组件只负责显示合并结果与保存移动后的顺序，
 * 保存时会把合并后的干净顺序一并落库，残项不会再被带回去。
 */
export function PoiBlocksBar({
  poi,
  actions,
  onBlocksDraft,
}: {
  poi: Poi
  actions: EditorActions
  /** 实时预览（R01）：顺序变化即上报草稿 */
  onBlocksDraft?: (blocks: NonNullable<Poi['blocks']>) => void
}) {
  const media = useQuery({
    queryKey: ['poi', 'media', poi.id],
    queryFn: () => api.media.ofPoi({ poiId: poi.id }),
  })
  const items = media.data?.items ?? []
  const byId = new Map(items.map((m) => [m.id, m]))
  const blocks: NonNullable<Poi['blocks']> = mergePoiBlocks(
    poi.blocks,
    // poi_media 只挂图片/视频（音频走讲解音频块）；kind 类型上带 audio，这里按实际挂载收窄
    items.flatMap((m) =>
      m.kind === 'image' || m.kind === 'video' ? [{ id: m.id, kind: m.kind }] : [],
    ),
  )
  const labelOf = (b: NonNullable<Poi['blocks']>[number]): string => {
    if (b.kind === 'text') return '文字介绍'
    if (b.kind === 'audio') return '讲解音频'
    if (b.kind === 'gallery') {
      const titles = (b.mediaIds ?? [])
        .map((id) => byId.get(id)?.title)
        .filter((t): t is string => Boolean(t))
      return titles.length
        ? `图集 · ${titles.length} 张（${titles.join('、')}）`
        : `图集 · ${(b.mediaIds ?? []).length} 张`
    }
    const item = b.mediaId ? byId.get(b.mediaId) : undefined
    if (!item) return '图片/视频（已移除）'
    return item.kind === 'video' ? `视频 · ${item.title}` : `图片 · ${item.title}`
  }
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const save = async (next: NonNullable<Poi['blocks']>) => {
    onBlocksDraft?.(next)
    try {
      await actions.update(poi, { blocks: next })
    } catch {
      // 失败原因由 actions 统一提示
    }
  }
  // R22：拖动排序为主，上下箭头保留作键盘/无障碍替代
  const move = (index: number, dir: -1 | 1) => void save(moveBy(blocks, index, dir))
  const drop = (index: number) => {
    if (dragIndex !== null && dragIndex !== index) void save(moveItem(blocks, dragIndex, index))
    setDragIndex(null)
  }
  if (!media.data) return null
  return (
    <div className="flex flex-col gap-2">
      <span className="text-small text-text-secondary">
        内容顺序（拖动排序，大屏上从上到下这样播）
      </span>
      <ol className="flex flex-col gap-1">
        {blocks.map((b, i) => (
          <li
            key={`${b.kind}-${b.mediaId ?? b.mediaIds?.join(',') ?? ''}-${i}`}
            draggable
            onDragStart={() => setDragIndex(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => drop(i)}
            onDragEnd={() => setDragIndex(null)}
            className={cx(
              'flex items-center justify-between gap-2 rounded-control border border-line-hairline px-2 py-1',
              dragIndex === i && 'opacity-40',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <GripVertical
                {...icon}
                aria-hidden
                className="shrink-0 cursor-grab text-text-muted"
              />
              <span className="truncate text-small text-text-primary">{labelOf(b)}</span>
            </span>
            <span className="flex shrink-0 gap-1">
              <Button
                type="button"
                variant="ghost"
                aria-label={`上移 ${labelOf(b)}`}
                disabled={i === 0 || actions.busy}
                onClick={() => move(i, -1)}
              >
                <ArrowUp {...icon} aria-hidden />
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-label={`下移 ${labelOf(b)}`}
                disabled={i === blocks.length - 1 || actions.busy}
                onClick={() => move(i, 1)}
              >
                <ArrowDown {...icon} aria-hidden />
              </Button>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** 框选后的批量操作 */
export function MultiPanel({
  ids,
  actions,
  onClear,
}: {
  ids: string[]
  actions: EditorActions
  onClear: () => void
}) {
  const toast = useToast()
  const run = async (fn: () => Promise<void>, title: string) => {
    try {
      await fn()
      toast.toast({ title, tone: 'success', onUndo: () => void actions.undo() })
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-text-primary">
        已选 <span className="font-mono tabular-nums">{ids.length}</span> 个点位
      </p>
      <p className="text-small text-text-muted">
        拖动其中任意一个整体移动；方向键微调 1 像素，按住 Shift 每次 10 像素。
      </p>
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">统一图标</span>
        <IconPicker
          value={null}
          onChange={(key) =>
            void run(() => actions.batch(ids, { iconKey: key }), `已改 ${ids.length} 个点位的图标`)
          }
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {LEVEL_OPTIONS.map((o) => (
          <Button
            key={o.value}
            size="sm"
            onClick={() =>
              void run(() => actions.batch(ids, { displayLevel: o.value }), `已设为「${o.label}」`)
            }
          >
            {o.label}
          </Button>
        ))}
      </div>
      <div className="flex gap-2">
        <ObjButton
          variant="danger"
          size="sm"
          onPress={() =>
            void run(() => actions.remove(ids), `已删除 ${ids.length} 个点位`).then(onClear)
          }
        >
          <Trash2 {...icon} aria-hidden />
          删除
        </ObjButton>
        <Button variant="ghost" size="sm" onClick={onClear}>
          取消选择
        </Button>
      </div>
    </div>
  )
}

export function SlotPanel({
  slot,
  space,
  onMoveSlot,
}: {
  slot: DeviceSlot
  space?: Space | undefined
  /** 在面板底图上点选新位置（走编辑器的 moveSlot：place 接口 + 可撤销 + 「已保存并下发终端」提示） */
  onMoveSlot?: ((id: string, from: Pixel | null, to: Pixel) => void) | undefined
}) {
  const toast = useToast()
  const qc = useQueryClient()
  const [heading, setHeading] = useState(() =>
    slot.heading === null ? 'none' : String(slot.heading),
  )
  /** 地图上对准的草稿位置：拖动/缩放地图不会每动一下就下发，确认后再保存 */
  const [draft, setDraft] = useState<Pixel | null>(slot.position?.pixel ?? null)
  useEffect(() => {
    setHeading(slot.heading === null ? 'none' : String(slot.heading))
  }, [slot.id, slot.heading])
  useEffect(() => {
    setDraft(slot.position?.pixel ?? null)
  }, [slot.id, slot.position?.pixel.x, slot.position?.pixel.y])
  const draftDirty =
    draft !== null &&
    (slot.position === null ||
      draft.x !== Math.round(slot.position.pixel.x) ||
      draft.y !== Math.round(slot.position.pixel.y))

  const saveHeading = async (v: string) => {
    setHeading(v)
    try {
      const fresh =
        (qc.getQueryData<DeviceSlot[]>(keys.slots(slot.projectId)) ?? []).find(
          (s) => s.id === slot.id,
        ) ?? slot
      await api.deviceSlot.update(
        { id: slot.id, expectedVersion: fresh.version, heading: v === 'none' ? null : Number(v) },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      void qc.invalidateQueries({ queryKey: keys.slots(slot.projectId) })
      toast.toast({ title: '已保存并下发终端', tone: 'success' })
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-text-primary">{slot.name}</p>
      {!slot.position && (
        <p className="flex items-center gap-2 text-small">
          <Badge tone="danger">未标位置</Badge>
          <span className="text-text-muted">终端不知道自己在哪，「您在这里」不会显示</span>
        </p>
      )}
      <p className="text-small text-text-muted">
        {slot.position
          ? '在下面地图上缩放、拖动，让十字准星对准新位置，再点「保存位置」；终端下次同步内容时按新位置显示。'
          : '在下面地图上对准这台终端的位置，然后点「保存位置」。'}
      </p>
      <dl className="grid grid-cols-3 gap-y-2 text-small">
        <dt className="text-text-muted">底图位置</dt>
        <dd className="col-span-2 font-mono tabular-nums text-text-primary">
          {slot.position
            ? `${Math.round(slot.position.pixel.x)}, ${Math.round(slot.position.pixel.y)}`
            : '未设定'}
        </dd>
      </dl>
      {space?.basemap && (
        <div className="flex flex-col gap-3">
          <PositionMap space={space} value={draft} heading={slot.heading} onChange={setDraft} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-caption text-text-muted">
              {draftDirty ? '位置有改动，记得保存后大屏才会跟着变' : '位置与已保存的一致'}
            </p>
            <Button
              variant="primary"
              size="sm"
              disabled={!draftDirty || !onMoveSlot}
              onClick={() => {
                if (!draft) return
                onMoveSlot?.(slot.id, slot.position?.pixel ?? null, draft)
              }}
            >
              保存位置
            </Button>
          </div>
          <Field label="屏幕朝向" hint="屏幕正面朝哪个方向（正北为 0°）">
            <Select
              aria-label="屏幕朝向"
              value={heading}
              onValueChange={(v) => void saveHeading(v)}
              options={HEADING_OPTIONS}
            />
          </Field>
        </div>
      )}
    </div>
  )
}

const STAGE: Record<string, string> = {
  preparing: '读取原图、生成各级',
  tiling: '切 512 瓦片',
  packing: '打包 PMTiles',
  storing: '存入对象存储',
}

/** 底图：上传新版本（切片进度实时推送）与版本切换 */
export function BasemapPanel({ space, onReady }: { space: Space; onReady: () => void }) {
  const versions = useBasemaps(space.id)
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{
    stage: string | null
    progress: number
    status: string
    error: string | null
  } | null>(null)

  const upload = async (file: File) => {
    try {
      const v = await uploadBasemap(space.id, file, setProgress)
      if (v.status === 'ready') {
        toast.toast({ title: `第 ${v.seq} 版底图已生效`, tone: 'success' })
        onReady()
      } else toast.toast({ title: `切片失败：${v.error ?? '未知原因'}`, tone: 'danger' })
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
      setProgress(null)
    } finally {
      void versions.refetch()
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="basemap-panel">
      <div className="flex flex-col gap-1">
        <p className="text-body text-text-primary">
          {space.tiles ? (
            <>
              第 <span className="font-mono tabular-nums">{space.tiles.seq}</span> 版 ·{' '}
              <span className="font-mono tabular-nums">
                {space.basemap?.width}×{space.basemap?.height}
              </span>{' '}
              · <span className="font-mono tabular-nums">{space.tiles.maxLevel + 1}</span> 级瓦片
            </>
          ) : space.basemap ? (
            '原图（未切片）'
          ) : (
            '还没有底图'
          )}
        </p>
        <p className="text-small text-text-muted">
          JPEG、PNG、WebP、TIFF，最大 5 亿像素。上传后自动切成 512 瓦片金字塔并打包成
          PMTiles，终端与后台读同一个文件。
        </p>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/tiff"
        className="sr-only"
        aria-label="选择底图文件"
        data-testid="basemap-file"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void upload(file)
          e.target.value = ''
        }}
      />
      <Button
        className="self-start"
        leading={<Upload {...icon} aria-hidden />}
        disabled={progress !== null && progress.status !== 'ready' && progress.status !== 'failed'}
        onClick={() => input.current?.click()}
      >
        上传新底图
      </Button>
      {progress && (
        <div
          className="flex flex-col gap-2"
          role="status"
          aria-live="polite"
          data-testid="tile-progress"
        >
          <div className="flex items-baseline justify-between text-small">
            <span className="text-text-secondary">
              {progress.status === 'ready'
                ? '切片完成'
                : progress.status === 'failed'
                  ? '切片失败'
                  : (STAGE[progress.stage ?? ''] ?? '排队中')}
            </span>
            <span className="font-mono tabular-nums text-text-primary">
              {Math.round(progress.progress * 100)}%
            </span>
          </div>
          <div className="h-1 overflow-hidden rounded-round bg-surface-hover">
            <div
              className={cx(
                'h-full rounded-round transition-transform duration-300',
                progress.status === 'failed' ? 'bg-status-danger' : 'bg-accent-secondary',
              )}
              style={{ width: '100%', transform: `translateX(${(progress.progress - 1) * 100}%)` }}
            />
          </div>
          {progress.error && <p className="text-small text-status-danger">{progress.error}</p>}
        </div>
      )}
      {(versions.data?.length ?? 0) > 0 && (
        <ul className="flex flex-col [&>*+*]:border-t [&>*+*]:border-line-hairline">
          {versions.data?.map((v) => (
            <li key={v.id} className="flex items-center gap-3 py-2">
              <span className="font-mono tabular-nums text-small text-text-primary">v{v.seq}</span>
              <span className="flex-1 truncate text-small text-text-muted">
                {v.width}×{v.height} · {v.tileCount} 块
              </span>
              {v.active ? (
                <span className="text-small text-text-secondary">当前</span>
              ) : v.status === 'ready' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void api.basemap
                      .activate({ id: v.id })
                      .then(() => {
                        onReady()
                        void versions.refetch()
                      })
                      .catch((e) => toast.toast({ title: toUserMessage(e), tone: 'danger' }))
                  }
                >
                  切换到这版
                </Button>
              ) : (
                <span className="text-small text-text-muted">
                  {v.status === 'failed' ? '失败' : '处理中'}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * 新建根空间（项目最上层的区域，下面再建楼栋、楼层）：先填名称再建，建好交给 [onCreated]（一般是选中它）。
 * 项目一个空间都没有时，这是空间页唯一的起点；有空间时放在空间树下面，用来再加一片区域。
 */
export function NewRootSpace({
  projectId,
  onCreated,
}: {
  projectId: string
  onCreated: (space: Space) => void
}) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const zh = name.trim()
  const submit = async () => {
    if (!zh || busy) return
    setBusy(true)
    try {
      const created = await api.space.create({
        projectId,
        parentId: null,
        kind: 'area',
        name: { zh },
      })
      setName('')
      toast.toast({ title: `已新建「${zh}」`, tone: 'success' })
      onCreated(created)
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      aria-label="新建根空间"
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Field label="新建根空间" className="min-w-0 flex-1">
        <Input
          placeholder="区域名称，如 北区、主馆"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Button
        type="submit"
        variant="secondary"
        loading={busy}
        disabled={!zh}
        leading={<Plus {...icon} aria-hidden />}
      >
        新建
      </Button>
    </form>
  )
}

/**
 * 空间树：层级缩进，就地改名（铅笔或双击名称，回车保存、Esc 取消，走 space.update）、上下移动（同级排序）、
 * 新建子空间、删除空空间。拖拽排序走 space.move
 */
export function SpaceTree({
  spaces,
  currentId,
  onPick,
  onChanged,
}: {
  spaces: readonly Space[]
  currentId: string | undefined
  onPick: (id: string) => void
  onChanged: () => void
}) {
  const toast = useToast()
  const [dragId, setDragId] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const children = (parentId: string | null) =>
    spaces.filter((s) => s.parentId === parentId).sort((a, b) => a.sort - b.sort)
  const act = (p: Promise<unknown>) =>
    p.then(onChanged).catch((e) => toast.toast({ title: toUserMessage(e), tone: 'danger' }))
  const KIND = { area: '区域', building: '楼栋', floor: '楼层' } as const
  const saveName = async (s: Space, draft: string) => {
    if (saving) return
    const r = renameSpaceInput(s, draft)
    if (!r.ok) {
      if (r.reason === 'unchanged') setEditing(null)
      else toast.toast({ title: RENAME_REASON[r.reason], tone: 'danger' })
      return
    }
    setSaving(true)
    try {
      await api.space.update(r.input)
      setEditing(null)
      toast.toast({ title: `已改名为「${r.input.name.zh}」`, tone: 'success' })
      onChanged()
    } catch (e) {
      toast.toast({ title: toUserMessage(e), tone: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  const rows: ReactNode[] = []
  const walk = (parentId: string | null, depth: number) => {
    const list = children(parentId)
    list.forEach((s, i) => {
      rows.push(
        <li
          key={s.id}
          draggable={editing?.id !== s.id}
          onDragStart={() => setDragId(s.id)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (dragId && dragId !== s.id)
              void act(api.space.move({ id: dragId, parentId: s.parentId, index: i }))
            setDragId(null)
          }}
          className="flex items-center gap-1"
          style={{ paddingLeft: depth * 16 }}
        >
          {editing?.id === s.id ? (
            <form
              aria-label={`给「${s.name.zh}」改名`}
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(e) => {
                e.preventDefault()
                void saveName(s, editing.draft)
              }}
            >
              <Input
                aria-label="空间名称"
                size="sm"
                focusStyle="border"
                className="min-w-0 flex-1"
                value={editing.draft}
                maxLength={SPACE_NAME_MAX}
                autoFocus
                onChange={(e) => setEditing({ id: s.id, draft: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    setEditing(null)
                  }
                }}
              />
              <IconAction label="保存名称" disabled={saving} submit>
                <Check {...icon} aria-hidden />
              </IconAction>
              <IconAction label="取消改名" onClick={() => setEditing(null)}>
                <X {...icon} aria-hidden />
              </IconAction>
            </form>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onPick(s.id)}
                onDoubleClick={() => setEditing({ id: s.id, draft: s.name.zh })}
                aria-current={s.id === currentId ? 'true' : undefined}
                className={cx(
                  focusRing,
                  'flex min-w-0 flex-1 items-center gap-2 rounded-control px-2 py-2 text-left hover:bg-surface-hover',
                  s.id === currentId ? 'text-accent-secondary' : 'text-text-primary',
                )}
              >
                <span className="truncate text-body">{s.name.zh}</span>
                <span className="shrink-0 text-caption text-text-muted">{KIND[s.kind]}</span>
              </button>
              <IconAction label="改名" onClick={() => setEditing({ id: s.id, draft: s.name.zh })}>
                <Pencil {...icon} aria-hidden />
              </IconAction>
              <IconAction
                label="上移"
                disabled={i === 0}
                onClick={() =>
                  void act(api.space.move({ id: s.id, parentId: s.parentId, index: i - 1 }))
                }
              >
                <ArrowUp {...icon} aria-hidden />
              </IconAction>
              <IconAction
                label="下移"
                disabled={i === list.length - 1}
                onClick={() =>
                  void act(api.space.move({ id: s.id, parentId: s.parentId, index: i + 1 }))
                }
              >
                <ArrowDown {...icon} aria-hidden />
              </IconAction>
              <IconAction
                label="新建下级"
                onClick={() =>
                  void act(
                    api.space.create({
                      projectId: s.projectId,
                      parentId: s.id,
                      kind: s.kind === 'area' ? 'building' : 'floor',
                      name: {
                        zh: s.kind === 'area' ? '新楼栋' : `${children(s.id).length + 1} 层`,
                      },
                    }),
                  )
                }
              >
                <Plus {...icon} aria-hidden />
              </IconAction>
              <IconAction
                label="删除"
                disabled={s.poiCount > 0 || children(s.id).length > 0}
                onClick={() => void act(api.space.delete({ id: s.id, expectedVersion: s.version }))}
              >
                <Trash2 {...icon} aria-hidden />
              </IconAction>
            </>
          )}
        </li>,
      )
      walk(s.id, depth + 1)
    })
  }
  walk(null, 0)
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-1" aria-label="空间树">
        {rows}
      </ul>
      <p className="text-caption text-text-muted">
        点铅笔或双击名称改名；拖动一行放到另一行上即排到它的位置；有点位或下级的空间不能删除。
      </p>
      {spaces[0] && (
        <div className="border-t border-line-hairline pt-3">
          <NewRootSpace
            projectId={spaces[0].projectId}
            onCreated={(created) => {
              onChanged()
              onPick(created.id)
            }}
          />
        </div>
      )}
    </div>
  )
}

function IconAction({
  label,
  disabled,
  onClick,
  submit,
  children,
}: {
  label: string
  disabled?: boolean
  onClick?: () => void
  /** 作为所在表单的提交按钮 */
  submit?: boolean
  children: ReactNode
}) {
  return (
    <Tooltip content={label}>
      <button
        type={submit ? 'submit' : 'button'}
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className={cx(
          focusRing,
          'inline-flex size-(--zj-control-sm) shrink-0 items-center justify-center rounded-control text-text-muted hover:bg-surface-hover hover:text-text-primary disabled:pointer-events-none disabled:opacity-40',
        )}
      >
        {children}
      </button>
    </Tooltip>
  )
}
