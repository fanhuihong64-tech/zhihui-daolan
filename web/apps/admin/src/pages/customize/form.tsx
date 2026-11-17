import {
  CUSTOMIZE_FIELDS,
  type CustomizeField,
  type CustomizeGroup,
  type CustomizeIssue,
  type CustomizePatch,
  type CustomizeSource,
  type ResolvedCustomization,
  sameValue,
  type TerminalCustomization,
} from '@zhijing/contract'
import {
  Button,
  Checkbox,
  ColorPicker,
  cx,
  focusRing,
  IconButton,
  Input,
  Select,
  Switch,
  WHITE,
} from '@zhijing/ui'
import { ChevronDown, ChevronUp, GripVertical, Plus, Trash2, Undo2 } from 'lucide-react'
import { type ReactNode, useEffect, useId, useState } from 'react'
import { usePoiTypes } from '../../api/queries.ts'
import { moveBy, moveItem } from '../space-editor/drag-sort.ts'
import {
  categoryValuesOf,
  LANG_LABELS,
  MODULE_LABELS,
  type ProjectCategoryRow,
  projectCategoryRows,
  type SourceNames,
  sourceText,
  valueText,
} from './model.ts'
import { Segmented } from './segmented.tsx'
import { StandbyAdjust, StandbyEditor, type StandbyPoi } from './standby.tsx'

export interface CustomizeFormProps {
  group: CustomizeGroup
  /** 含本层草稿的合并结果 */
  resolved: ResolvedCustomization
  /** 不含本层的合并结果（「恢复继承」后的值与来源） */
  parent: ResolvedCustomization
  /** 本层草稿 */
  patch: CustomizePatch
  names: SourceNames
  /** 项目启用的语种（可选语言只能从这里选） */
  languages: readonly string[]
  issues: readonly CustomizeIssue[]
  readOnly: boolean
  onSet: <K extends CustomizeField>(field: K, value: TerminalCustomization[K]) => void
  onReset: (field: CustomizeField) => void
  /** 素材库所在项目（待机播放从这里选素材） */
  projectId: string
  /** 可加为亮点的点位 */
  pois: readonly StandbyPoi[]
  /** 取自项目 Logo 的推荐色、项目品牌色 */
  logoColors: readonly string[]
  projectBrandColor: string | null
  /** 这一层是不是项目层（项目层没有「继承上层」可选） */
  isProject: boolean
  /** 一次改多项（切换待机内容的方式时同时设、清几项）；undefined = 恢复继承 */
  onPatch: (changes: Partial<Record<CustomizeField, unknown>>) => void
}

type Ctx = CustomizeFormProps

/** 一项设置的外框：名称、控件、来源（来自哪一层 / 本层设置 + 恢复继承）、校验问题 */
function Row({
  ctx,
  field,
  children,
  inline,
  hint,
  draftIssue,
  quietInherit,
}: {
  ctx: Ctx
  field: CustomizeField
  children: (labelId: string) => ReactNode
  inline?: boolean
  hint?: ReactNode
  /** 继承时不写「来自哪一层」（首页分类跟随项目分类，那句来源说法既多余又不准）；本层改过仍可恢复继承 */
  quietInherit?: boolean
  /** 正在输入、还没提交的值不合法时的提示（边输边提示，不等失焦） */
  draftIssue?: string | null | undefined
}) {
  const id = useId()
  const own = Object.hasOwn(ctx.patch, field)
  const source: CustomizeSource = ctx.resolved.sources[field]
  const issue =
    ctx.issues.find((i) => i.field === field) ??
    (draftIssue ? { field, message: draftIssue } : undefined)
  const label = CUSTOMIZE_FIELDS[field].label
  return (
    <div
      data-field={field}
      data-source={own ? 'own' : source.layer}
      className="flex flex-col gap-2 border-b border-line-hairline py-4 last:border-b-0"
    >
      <div className={cx('flex gap-3', inline ? 'items-center justify-between' : 'flex-col')}>
        <span id={id} className="text-body text-text-primary">
          {label}
        </span>
        {children(id)}
      </div>
      {hint && <p className="text-small text-text-muted">{hint}</p>}
      {(own || !quietInherit) && (
        <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-small">
          {own ? (
            <>
              <span className="text-text-secondary" data-testid="source-own">
                本层设置
              </span>
              <span className="min-w-0 text-text-muted">
                · 继承值 {valueText(field, ctx.parent.values[field])}（
                {sourceText(ctx.parent.sources[field], ctx.names)}）
              </span>
              {!ctx.readOnly && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="-my-1 ml-auto"
                  leading={<Undo2 className="size-4" aria-hidden />}
                  onClick={() => ctx.onReset(field)}
                  aria-label={`${label}恢复继承`}
                >
                  恢复继承
                </Button>
              )}
            </>
          ) : (
            <span className="text-text-muted" data-testid="source-inherit">
              来自{sourceText(source, ctx.names)}
            </span>
          )}
        </div>
      )}
      {issue && (
        <p className="text-small text-status-danger" role="alert">
          {issue.message}
          {issue.suggestion && !ctx.readOnly && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-2"
              onClick={() => ctx.onSet('theme.brandColor', issue.suggestion ?? null)}
            >
              改用 {issue.suggestion}
            </Button>
          )}
        </p>
      )}
    </div>
  )
}

function SegmentRow<K extends CustomizeField>({
  ctx,
  field,
  options,
  hint,
}: {
  ctx: Ctx
  field: K
  options: readonly { value: string; label: string }[]
  hint?: ReactNode
}) {
  return (
    <Row ctx={ctx} field={field} hint={hint}>
      {(labelId) => (
        <Segmented
          aria-labelledby={labelId}
          disabled={ctx.readOnly}
          value={String(ctx.resolved.values[field])}
          onChange={(v) => ctx.onSet(field, v as TerminalCustomization[K])}
          options={options}
        />
      )}
    </Row>
  )
}

function SwitchRow({ ctx, field, hint }: { ctx: Ctx; field: CustomizeField; hint?: ReactNode }) {
  return (
    <Row ctx={ctx} field={field} inline hint={hint}>
      {(labelId) => (
        <Switch
          aria-labelledby={labelId}
          disabled={ctx.readOnly}
          checked={Boolean(ctx.resolved.values[field])}
          onCheckedChange={(on) => ctx.onSet(field, on as never)}
        />
      )}
    </Row>
  )
}

/** 整数输入：输入过程中保留原文，失焦或回车时提交（范围由契约校验，超出时在下方提示） */
function IntInput({
  value,
  onCommit,
  unit,
  disabled,
  labelId,
  invalid,
  onDraft,
}: {
  value: number
  onCommit: (v: number) => void
  unit: string
  disabled: boolean
  labelId: string
  /** 正在输入的值不合法（提示由所在的行显示） */
  invalid?: boolean
  /** 输入框里的文字变了（边输边校验用） */
  onDraft?: (text: string) => void
}) {
  const [text, setTextState] = useState(String(value))
  const setText = (next: string) => {
    setTextState(next)
    onDraft?.(next)
  }
  // 外部值变化（提交、恢复继承、切换层）时回填输入框
  useEffect(() => setText(String(value)), [value])
  const commit = () => {
    const n = Number.parseInt(text, 10)
    if (Number.isFinite(n) && n !== value) onCommit(n)
    else setText(String(value))
  }
  return (
    <Input
      aria-labelledby={labelId}
      aria-invalid={invalid || undefined}
      inputMode="numeric"
      className="w-24"
      disabled={disabled}
      value={text}
      onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
      trailing={<span className="text-small text-text-muted">{unit}</span>}
    />
  )
}

function IntRow({
  ctx,
  field,
  unit,
  hint,
}: {
  ctx: Ctx
  field: CustomizeField
  unit: string
  hint?: ReactNode
}) {
  const [draftIssue, setDraftIssue] = useState<string | null>(null)
  // 按契约里这个定制项的取值规则校验正在输入的数字（与发布前的校验同一份 schema）
  const onDraft = (text: string) => {
    const n = Number.parseInt(text, 10)
    const parsed = Number.isFinite(n) ? CUSTOMIZE_FIELDS[field].schema.safeParse(n) : null
    setDraftIssue(
      parsed && !parsed.success
        ? `${CUSTOMIZE_FIELDS[field].label}：${parsed.error.issues[0]?.message ?? '值不合法'}`
        : null,
    )
  }
  return (
    <Row ctx={ctx} field={field} inline hint={hint} draftIssue={draftIssue}>
      {(labelId) => (
        <IntInput
          labelId={labelId}
          unit={unit}
          disabled={ctx.readOnly}
          value={Number(ctx.resolved.values[field])}
          onCommit={(v) => ctx.onSet(field, v as never)}
          invalid={draftIssue !== null}
          onDraft={onDraft}
        />
      )}
    </Row>
  )
}

function TimeRow({ ctx, field }: { ctx: Ctx; field: CustomizeField }) {
  return (
    <Row ctx={ctx} field={field} inline>
      {(labelId) => (
        <span className="w-24 shrink-0">
          <Input
            type="time"
            aria-labelledby={labelId}
            className="font-mono tabular-nums"
            disabled={ctx.readOnly}
            value={String(ctx.resolved.values[field])}
            onChange={(e) => e.target.value && ctx.onSet(field, e.target.value as never)}
          />
        </span>
      )}
    </Row>
  )
}

/** 品牌色的几个现成选择（白字对比度都在 4.5:1 以上）；null = 朱砂默认 */
const BRAND_PRESETS: readonly { value: string; name: string }[] = [
  { value: '#2F5B88', name: '石青' }, // check-styles-ignore 客户品牌色候选（数据，不是界面样式）
  { value: '#8A5A2E', name: '赭石' }, // check-styles-ignore 客户品牌色候选（数据，不是界面样式）
  { value: '#55554F', name: '墨灰' }, // check-styles-ignore 客户品牌色候选（数据，不是界面样式）
]

function BrandRow({ ctx }: { ctx: Ctx }) {
  const value = ctx.resolved.values['theme.brandColor']
  return (
    <Row
      ctx={ctx}
      field="theme.brandColor"
      hint={
        ctx.projectBrandColor
          ? `不设时用项目品牌色 ${ctx.projectBrandColor}；只换主操作按钮与品牌位，「您在这里」始终是朱砂`
          : '只换主操作按钮与品牌位，「您在这里」始终是朱砂'
      }
    >
      {(labelId) => (
        <fieldset aria-labelledby={labelId} className="m-0 flex min-w-0 border-0 p-0">
          <ColorPicker
            label="品牌色"
            value={value}
            disabled={ctx.readOnly}
            onChange={(v) => ctx.onSet('theme.brandColor', v)}
            allowNone={{
              label: ctx.projectBrandColor ? '项目品牌色' : '朱砂（默认）',
              swatchClassName: 'bg-accent-fill',
            }}
            suggestions={ctx.logoColors.map((c) => ({ value: c, name: '取自 Logo' }))}
            presets={BRAND_PRESETS}
            contrast={{ against: WHITE, min: 4.5, label: '白字' }}
            enforceContrast
          />
        </fieldset>
      )}
    </Row>
  )
}

type StandbyMode = 'inherit' | 'adjust' | 'replace'

function StandbyRow({ ctx }: { ctx: Ctx }) {
  const own = (k: CustomizeField) => Object.hasOwn(ctx.patch, k)
  const mode: StandbyMode = own('standby.playlist')
    ? 'replace'
    : own('standby.add') || own('standby.remove')
      ? 'adjust'
      : 'inherit'
  const inherited = ctx.parent.values['standby.playlist']
  const setMode = (m: StandbyMode) => {
    if (m === mode) return
    if (m === 'inherit')
      ctx.onPatch({
        'standby.playlist': undefined,
        'standby.add': undefined,
        'standby.remove': undefined,
      })
    else if (m === 'adjust')
      ctx.onPatch({ 'standby.playlist': undefined, 'standby.add': [], 'standby.remove': [] })
    // 整份换一套：从上层的列表起步（去掉、追加的也算进去），之后随便改
    else
      ctx.onPatch({
        'standby.playlist': structuredClone(inherited),
        'standby.add': [],
        'standby.remove': [],
      })
  }
  const editor = (
    <StandbyEditor
      value={ctx.resolved.values['standby.playlist']}
      onChange={(v) => ctx.onSet('standby.playlist', v)}
      projectId={ctx.projectId}
      pois={ctx.pois}
      readOnly={ctx.readOnly || (!ctx.isProject && mode !== 'replace')}
    />
  )
  return (
    <Row
      ctx={ctx}
      field="standby.playlist"
      hint="图片按秒数停留，视频可以播完为止；点位亮点用点位封面与名字"
    >
      {(labelId) =>
        ctx.isProject ? (
          editor
        ) : (
          <div className="flex flex-col gap-3">
            <Segmented
              aria-labelledby={labelId}
              testId="standby-mode"
              disabled={ctx.readOnly}
              value={mode}
              onChange={setMode}
              options={[
                { value: 'inherit', label: '和上层一样' },
                { value: 'adjust', label: '在上层基础上增减' },
                { value: 'replace', label: '这里单独一套' },
              ]}
            />
            {mode === 'adjust' ? (
              <StandbyAdjust
                inherited={inherited}
                remove={ctx.resolved.values['standby.remove']}
                add={ctx.resolved.values['standby.add']}
                onChange={(n) => ctx.onPatch({ 'standby.remove': n.remove, 'standby.add': n.add })}
                projectId={ctx.projectId}
                pois={ctx.pois}
                readOnly={ctx.readOnly}
              />
            ) : (
              editor
            )}
          </div>
        )
      }
    </Row>
  )
}

function CaptionRow({ ctx }: { ctx: Ctx }) {
  const value = ctx.resolved.values['standby.caption']
  const [text, setText] = useState(value ?? '')
  useEffect(() => setText(value ?? ''), [value])
  return (
    <Row
      ctx={ctx}
      field="standby.caption"
      hint="屏保与待机画面上的一句话，不写就显示「轻触屏幕开始导览」"
    >
      {(labelId) => (
        <Input
          aria-labelledby={labelId}
          maxLength={60}
          disabled={ctx.readOnly}
          placeholder="轻触屏幕开始导览"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => ctx.onSet('standby.caption', text.trim() ? text.trim() : null)}
        />
      )}
    </Row>
  )
}

function move<T>(list: readonly T[], i: number, d: -1 | 1): T[] {
  const next = [...list]
  const j = i + d
  if (j < 0 || j >= next.length) return next
  const a = next[i] as T
  next[i] = next[j] as T
  next[j] = a
  return next
}

function Reorder({
  index,
  count,
  name,
  disabled,
  onMove,
}: {
  index: number
  count: number
  name: string
  disabled: boolean
  onMove: (d: -1 | 1) => void
}) {
  return (
    <span className="flex shrink-0">
      <IconButton
        size="sm"
        label={`${name}上移`}
        disabled={disabled || index === 0}
        onClick={() => onMove(-1)}
      >
        <ChevronUp className="size-4" aria-hidden />
      </IconButton>
      <IconButton
        size="sm"
        label={`${name}下移`}
        disabled={disabled || index === count - 1}
        onClick={() => onMove(1)}
      >
        <ChevronDown className="size-4" aria-hidden />
      </IconButton>
    </span>
  )
}

function ModulesRow({ ctx }: { ctx: Ctx }) {
  const list = ctx.resolved.values.modules
  return (
    <Row ctx={ctx} field="modules" hint="开关与上下排序；时间、天气显示在顶栏">
      {(labelId) => (
        <ul aria-labelledby={labelId} className="flex flex-col" data-testid="modules-list">
          {list.map((m, i) => (
            <li key={m.key} className="flex h-12 items-center gap-2">
              <Reorder
                index={i}
                count={list.length}
                name={MODULE_LABELS[m.key]}
                disabled={ctx.readOnly}
                onMove={(d) => ctx.onSet('modules', move(list, i, d))}
              />
              <span className="min-w-0 flex-1 truncate text-body text-text-primary">
                {MODULE_LABELS[m.key]}
              </span>
              <Switch
                aria-label={MODULE_LABELS[m.key]}
                disabled={ctx.readOnly}
                checked={m.enabled}
                onCheckedChange={(on) =>
                  ctx.onSet(
                    'modules',
                    list.map((x) => (x.key === m.key ? { ...x, enabled: on } : x)),
                  )
                }
              />
            </li>
          ))}
        </ul>
      )}
    </Row>
  )
}

/**
 * 首页分类（t3g）：跟随项目的全部分类，默认全开；一行一个分类，只有开关和拖动排序。
 * 老项目存的是固定 6 组，打开时按分类图标映射过来（见 projectCategoryRows），动一下就存成新口径。
 */
function CategoriesRow({ ctx }: { ctx: Ctx }) {
  const types = usePoiTypes(ctx.projectId)
  const rows = projectCategoryRows(ctx.resolved.values.categories, types.data ?? [])
  const set = (next: ProjectCategoryRow[]) => ctx.onSet('categories', categoryValuesOf(next))
  const [drag, setDrag] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  return (
    <Row ctx={ctx} field="categories" quietInherit>
      {(labelId) =>
        rows.length === 0 ? (
          <p className="text-small text-text-muted" data-testid="categories-empty">
            还没有分类
          </p>
        ) : (
          <ul aria-labelledby={labelId} className="flex flex-col" data-testid="categories-list">
            {rows.map((c, i) => (
              <li
                key={c.typeId}
                draggable={!ctx.readOnly}
                data-testid="categories-row"
                data-over={over === i && drag !== i ? '' : undefined}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  setDrag(i)
                }}
                onDragOver={(e) => {
                  if (drag === null) return
                  e.preventDefault()
                  setOver(i)
                }}
                onDragEnd={() => {
                  setDrag(null)
                  setOver(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  if (drag !== null && drag !== i) set(moveItem(rows, drag, i))
                  setDrag(null)
                  setOver(null)
                }}
                onKeyDown={(e) => {
                  if (!e.altKey || ctx.readOnly) return
                  if (e.key === 'ArrowUp') set(moveBy(rows, i, -1))
                  if (e.key === 'ArrowDown') set(moveBy(rows, i, 1))
                }}
                className={cx(
                  'flex h-12 items-center gap-2 rounded-control border-t-2 border-transparent',
                  drag === i && 'opacity-40',
                  over === i && drag !== i && 'border-accent-secondary',
                )}
              >
                <span
                  className={cx(
                    'flex size-6 items-center justify-center text-text-muted',
                    !ctx.readOnly && 'cursor-grab',
                  )}
                  aria-hidden
                >
                  <GripVertical className="size-4" />
                </span>
                <span className="min-w-0 flex-1 truncate text-body text-text-primary">
                  {c.name}
                </span>
                <Switch
                  aria-label={`显示${c.name}`}
                  disabled={ctx.readOnly}
                  checked={c.enabled}
                  onCheckedChange={(on) =>
                    set(rows.map((x) => (x.typeId === c.typeId ? { ...x, enabled: on } : x)))
                  }
                />
              </li>
            ))}
          </ul>
        )
      }
    </Row>
  )
}

function PeriodsRow({ ctx }: { ctx: Ctx }) {
  const list = ctx.resolved.values['sound.periods']
  const set = (next: typeof list) => ctx.onSet('sound.periods', next)
  return (
    <Row ctx={ctx} field="sound.periods" hint="时段内用这里的音量，时段外用「时段外音量」">
      {(labelId) => (
        <fieldset aria-labelledby={labelId} className="min-w-0 flex flex-col gap-2">
          {list.map((p, i) => (
            <div key={`${i}-${p.from}`} className="flex flex-wrap items-center gap-2">
              <span className="w-24 shrink-0">
                <Input
                  type="time"
                  size="sm"
                  aria-label={`第 ${i + 1} 段开始`}
                  className="font-mono tabular-nums"
                  disabled={ctx.readOnly}
                  value={p.from}
                  onChange={(e) =>
                    e.target.value &&
                    set(list.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))
                  }
                />
              </span>
              <span className="text-text-muted">–</span>
              <span className="w-24 shrink-0">
                <Input
                  type="time"
                  size="sm"
                  aria-label={`第 ${i + 1} 段结束`}
                  className="font-mono tabular-nums"
                  disabled={ctx.readOnly}
                  value={p.to}
                  onChange={(e) =>
                    e.target.value &&
                    set(list.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))
                  }
                />
              </span>
              <IntInput
                labelId={labelId}
                unit="%"
                disabled={ctx.readOnly}
                value={p.percent}
                onCommit={(v) => set(list.map((x, j) => (j === i ? { ...x, percent: v } : x)))}
              />
              <IconButton
                size="sm"
                label={`删除第 ${i + 1} 段`}
                disabled={ctx.readOnly}
                onClick={() => set(list.filter((_, j) => j !== i))}
              >
                <Trash2 className="size-4" aria-hidden />
              </IconButton>
            </div>
          ))}
          {!ctx.readOnly && list.length < 8 && (
            <Button
              size="sm"
              variant="ghost"
              className="self-start"
              leading={<Plus className="size-4" aria-hidden />}
              onClick={() => set([...list, { from: '08:00', to: '18:00', percent: 60 }])}
            >
              加一个时段
            </Button>
          )}
        </fieldset>
      )}
    </Row>
  )
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

function WeekdaysRow({ ctx }: { ctx: Ctx }) {
  const list = ctx.resolved.values['power.offWeekdays']
  return (
    <Row ctx={ctx} field="power.offWeekdays" hint="选中的日子全天不开机（如闭馆日）">
      {(labelId) => (
        <fieldset aria-labelledby={labelId} className="min-w-0 flex flex-wrap gap-1">
          {WEEKDAYS.map((w, i) => {
            const day = i + 1
            const on = list.includes(day)
            return (
              <button
                key={w}
                type="button"
                aria-pressed={on}
                disabled={ctx.readOnly}
                onClick={() =>
                  ctx.onSet(
                    'power.offWeekdays',
                    on ? list.filter((d) => d !== day) : [...list, day].sort((a, b) => a - b),
                  )
                }
                className={cx(
                  focusRing,
                  'size-8 rounded-control border text-small transition-colors',
                  ctx.readOnly
                    ? 'zj-obj-flat-disabled'
                    : on
                      ? 'border-surface-inverse bg-surface-inverse text-text-inverse'
                      : 'border-line-hairline text-text-secondary hover:bg-surface-hover',
                )}
              >
                {w}
              </button>
            )
          })}
        </fieldset>
      )}
    </Row>
  )
}

function LanguagesRow({ ctx }: { ctx: Ctx }) {
  const list = ctx.resolved.values['languages.enabled']
  return (
    <Row ctx={ctx} field="languages.enabled" hint="都不选时跟随项目已启用的语种">
      {(labelId) => (
        <fieldset aria-labelledby={labelId} className="min-w-0 flex flex-wrap gap-x-6 gap-y-2">
          {ctx.languages.map((l) => (
            <Checkbox
              key={l}
              label={LANG_LABELS[l]?.name ?? l}
              disabled={ctx.readOnly}
              checked={list.includes(l)}
              onCheckedChange={(on) =>
                ctx.onSet(
                  'languages.enabled',
                  on === true
                    ? ctx.languages.filter((x) => x === l || list.includes(x))
                    : list.filter((x) => x !== l),
                )
              }
            />
          ))}
        </fieldset>
      )}
    </Row>
  )
}

function DefaultLanguageRow({ ctx }: { ctx: Ctx }) {
  const enabled = ctx.resolved.values['languages.enabled']
  const choices = enabled.length ? enabled : ctx.languages
  return (
    <Row ctx={ctx} field="languages.default" inline>
      {(labelId) => (
        <span className="w-1/2">
          <Select
            aria-labelledby={labelId}
            disabled={ctx.readOnly}
            value={ctx.resolved.values['languages.default'] ?? 'project'}
            onValueChange={(v) => ctx.onSet('languages.default', v === 'project' ? null : v)}
            options={[
              { value: 'project', label: '跟随项目默认' },
              ...choices.map((l) => ({ value: l, label: LANG_LABELS[l]?.name ?? l })),
            ]}
          />
        </span>
      )}
    </Row>
  )
}

function PersonaRow({ ctx }: { ctx: Ctx }) {
  const value = ctx.resolved.values['guide.persona']
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => {
    const t = text.trim().slice(0, 20)
    if (t && t !== value) ctx.onSet('guide.persona', t)
    else setText(value)
  }
  return (
    <Row ctx={ctx} field="guide.persona" inline>
      {(labelId) => (
        <Input
          aria-labelledby={labelId}
          className="max-w-1/2"
          maxLength={20}
          disabled={ctx.readOnly}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
        />
      )}
    </Row>
  )
}

const LAYOUT_OPTIONS = [
  { value: 'map', label: '地图为主' },
  { value: 'large', label: '大按钮' },
  { value: 'list', label: '列表为主' },
] as const

/** 按分组编辑：每项显示当前值的来源层，本层改过的可一键恢复继承 */
export function CustomizeForm(props: CustomizeFormProps) {
  const ctx = props
  const v = props.resolved.values
  switch (props.group) {
    case 'theme':
      return (
        <div data-testid="form-theme">
          <SegmentRow
            ctx={ctx}
            field="theme.mode"
            options={[
              { value: 'dark', label: '黛蓝深色' },
              { value: 'light', label: '墨白浅色' },
              { value: 'timed', label: '按时段' },
            ]}
            hint="按时段时，终端按项目时区在本地切换，不依赖网络"
          />
          {v['theme.mode'] === 'timed' && (
            <>
              <TimeRow ctx={ctx} field="theme.lightFrom" />
              <TimeRow ctx={ctx} field="theme.darkFrom" />
            </>
          )}
          <BrandRow ctx={ctx} />
          <SegmentRow
            ctx={ctx}
            field="theme.fontScale"
            options={[
              { value: 'standard', label: '标准字' },
              { value: 'large', label: '大字' },
              { value: 'xlarge', label: '特大字' },
            ]}
          />
        </div>
      )
    case 'layout':
      return (
        <div data-testid="form-layout">
          <SegmentRow ctx={ctx} field="layout.portrait" options={LAYOUT_OPTIONS} />
          <SegmentRow
            ctx={ctx}
            field="layout.landscape"
            options={LAYOUT_OPTIONS}
            hint="模板只决定区域和模块位置，组件都是同一套"
          />
        </div>
      )
    case 'modules':
      return <ModulesRow ctx={ctx} />
    case 'categories':
      return <CategoriesRow ctx={ctx} />
    case 'attract':
      return (
        <div data-testid="form-attract">
          <SegmentRow
            ctx={ctx}
            field="attract.mode"
            options={[
              { value: 'drift', label: '底图慢漂移' },
              { value: 'still', label: '静止' },
            ]}
          />
          {v['attract.mode'] === 'drift' && (
            <IntRow ctx={ctx} field="attract.driftSeconds" unit="秒" />
          )}
          <SwitchRow ctx={ctx} field="attract.highlights" hint="轮播内容里标为亮点的点位" />
          {v['attract.highlights'] && (
            <IntRow ctx={ctx} field="attract.carouselSeconds" unit="秒" />
          )}
        </div>
      )
    case 'standby':
      return (
        <div data-testid="form-standby">
          <SwitchRow
            ctx={ctx}
            field="standby.enabled"
            hint="没人操作时轮播图片、视频或点位亮点，代替地图屏保；有人一碰就回到首页"
          />
          <IntRow ctx={ctx} field="standby.idleSeconds" unit="秒" hint="从最后一次触摸算起" />
          <CaptionRow ctx={ctx} />
          <StandbyRow ctx={ctx} />
        </div>
      )
    case 'schedule':
      return (
        <div data-testid="form-schedule">
          <IntRow ctx={ctx} field="idle.homeSeconds" unit="秒" />
          <IntRow
            ctx={ctx}
            field="idle.recenterSeconds"
            unit="秒"
            hint="游客拖走地图后，没人操作多久自动回到「您在这里」；填 0 关闭，或填 5–600 秒"
          />
          <IntRow ctx={ctx} field="idle.attractSeconds" unit="秒" />
          <SwitchRow ctx={ctx} field="sound.keySound" />
          <PeriodsRow ctx={ctx} />
          <IntRow ctx={ctx} field="sound.otherPercent" unit="%" hint="0 为静音" />
          <SwitchRow ctx={ctx} field="power.enabled" />
          {v['power.enabled'] && (
            <>
              <TimeRow ctx={ctx} field="power.on" />
              <TimeRow ctx={ctx} field="power.off" />
              <WeekdaysRow ctx={ctx} />
            </>
          )}
        </div>
      )
    case 'language':
      return (
        <div data-testid="form-language">
          <LanguagesRow ctx={ctx} />
          <DefaultLanguageRow ctx={ctx} />
          <SwitchRow ctx={ctx} field="a11y.largeText" />
          <SwitchRow ctx={ctx} field="a11y.voice" />
          <SwitchRow ctx={ctx} field="a11y.highContrast" />
          <SwitchRow ctx={ctx} field="a11y.reachBand" hint="常用操作压在屏幕下半部，轮椅可及" />
        </div>
      )
    case 'guide':
      return (
        <div data-testid="form-guide">
          <SwitchRow ctx={ctx} field="guide.enabled" />
          <PersonaRow ctx={ctx} />
          <SegmentRow
            ctx={ctx}
            field="guide.tone"
            options={[
              { value: 'warm', label: '亲切' },
              { value: 'formal', label: '庄重' },
              { value: 'lively', label: '活泼' },
            ]}
          />
          <SegmentRow
            ctx={ctx}
            field="guide.offline"
            options={[
              { value: 'local', label: '本地问答' },
              { value: 'hide', label: '隐藏入口' },
            ]}
          />
        </div>
      )
    default:
      return null
  }
}

/** 本层草稿里改了这一组的几项（分组标签上的计数） */
export function ownCount(patch: CustomizePatch, group: CustomizeGroup) {
  return Object.keys(patch).filter((k) => CUSTOMIZE_FIELDS[k as CustomizeField]?.group === group)
    .length
}

/** 设一个值：和继承值相同就不在本层写（保持「只写和上层不同的项」） */
export function setInPatch<K extends CustomizeField>(
  patch: CustomizePatch,
  parent: TerminalCustomization,
  field: K,
  value: TerminalCustomization[K],
): CustomizePatch {
  const next = { ...patch }
  if (sameValue(parent[field], value)) delete next[field]
  else next[field] = value
  return next
}
