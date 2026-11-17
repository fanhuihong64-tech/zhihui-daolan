import { useRouterState } from '@tanstack/react-router'
import type { Intent, IntentObject, Session } from '@zhijing/contract'
import type { FrecencyStore, IntentContext, IntentEngine, ParseResult } from '@zhijing/intent'
import { cx, icon, Kbd, useBreakpoint, usePresets } from '@zhijing/ui'
import {
  AudioLines,
  Bell,
  BookOpenText,
  Building2,
  ChartLine,
  CornerDownLeft,
  Cpu,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Languages,
  LayoutDashboard,
  LifeBuoy,
  type LucideIcon,
  MapPin,
  MapPinned,
  Moon,
  Palette as PaletteIcon,
  ScrollText,
  Search,
  Send,
  ShieldCheck,
  TriangleAlert,
  Users,
  Waves,
  X,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Dialog as D } from 'radix-ui'
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { canEnterSystem, showSystemNav } from '../../auth/access.ts'
import { ObjButton } from '../../objects/components.tsx'
import { isPlatformSession } from '../../shell/nav.ts'
import type { CurrentProject } from '../../shell/project.ts'
import { ACTIONS } from './actions/index.ts'
import { createActionsFor } from './create-actions.ts'
import { type PaletteEntity, usePaletteEntities } from './entities.tsx'
import { normalizeText, scoreTarget } from './match.ts'
import { recordRecent, useRecent } from './recent.ts'
import {
  navActionForPath,
  type PaletteAccess,
  type PaletteAction,
  type PaletteIo,
  visibleActions,
} from './registry.ts'

const INTENT_ICON: Record<IntentObject, LucideIcon> = {
  home: LayoutDashboard,
  project: FolderKanban,
  space: MapPinned,
  poi: MapPin,
  device: Cpu,
  deviceSlot: Cpu,
  content: FileText,
  introSheet: FileSpreadsheet,
  voice: AudioLines,
  knowledge: BookOpenText,
  release: Send,
  insight: ChartLine,
  member: Users,
  role: ShieldCheck,
  audit: ScrollText,
  org: Building2,
  notification: Bell,
  theme: Moon,
  motion: Waves,
  terminal: PaletteIcon,
  phrasebook: Languages,
  assist: LifeBuoy,
}

let enginePromise:
  | Promise<{ engine: IntentEngine; mod: typeof import('@zhijing/intent') }>
  | undefined

/** 意图引擎按需加载（含拼音词库），外壳空闲时预取 */
export function loadIntentEngine() {
  enginePromise ??= import('@zhijing/intent').then((mod) => ({
    engine: mod.createIntentEngine(),
    mod,
  }))
  return enginePromise
}

interface Row {
  key: string
  label: string
  meta?: string
  icon: LucideIcon
  kind: 'action' | 'entity' | 'intent' | 'create'
  action?: PaletteAction
  entity?: PaletteEntity
  intent?: Intent
}

interface Section {
  title: string
  rows: Row[]
}

const ENTITY_ORDER: Record<string, number> = {
  项目: 0,
  空间: 1,
  点位: 2,
  设备: 3,
  客户: 4,
  媒体: 5,
  点位类型: 6,
  设备类型: 7,
}

const ACTION_ORDER: Record<string, number> = {
  新建: 20,
  操作: 21,
  前往: 22,
  设置: 23,
  平台: 24,
  外观: 25,
}

const sectionRank = (title: string) => ENTITY_ORDER[title] ?? ACTION_ORDER[title] ?? 90

function actionRow(action: PaletteAction): Row {
  return {
    key: `action:${action.id}`,
    label: action.title,
    meta: action.group,
    icon: action.icon,
    kind: 'action',
    action,
  }
}

function entityRow(entity: PaletteEntity): Row {
  return {
    key: entity.key,
    label: entity.title,
    meta: entity.meta ? `${entity.typeLabel} · ${entity.meta}` : entity.typeLabel,
    icon: entity.icon,
    kind: 'entity',
    entity,
  }
}

function intentRow(intent: Intent, index: number): Row {
  return {
    key: `intent:${intent.action}:${index}`,
    label: intent.explanation,
    meta: '一句话',
    icon: INTENT_ICON[intent.object] ?? Search,
    kind: 'intent',
    intent,
  }
}

/** 搜索有结果时：对象与动作各自分组，按组内最高分排；每组最多 5 条、总共 20 条 */
function directSections(
  query: string,
  actions: readonly PaletteAction[],
  entities: readonly PaletteEntity[],
): Section[] {
  if (!normalizeText(query)) return []
  const grouped = new Map<string, { row: Row; score: number }[]>()
  const add = (title: string, row: Row, score: number) => {
    if (score <= 0) return
    grouped.set(title, [...(grouped.get(title) ?? []), { row, score }])
  }
  for (const entity of entities)
    add(
      entity.typeLabel,
      entityRow(entity),
      scoreTarget(query, { title: entity.title, aliases: entity.aliases }),
    )
  for (const action of actions)
    add(
      action.group,
      actionRow(action),
      scoreTarget(query, {
        title: action.title,
        keywords: [action.group, ...(action.keywords ?? [])],
      }),
    )

  const sections = [...grouped.entries()]
    .map(([title, scored]) => {
      const sorted = [...scored].sort(
        (a, b) => b.score - a.score || a.row.label.localeCompare(b.row.label, 'zh-CN'),
      )
      return { title, rows: sorted.slice(0, 5).map((x) => x.row), best: sorted[0]?.score ?? 0 }
    })
    .sort((a, b) => b.best - a.best || sectionRank(a.title) - sectionRank(b.title))

  let left = 20
  return sections.flatMap((section) => {
    if (left <= 0) return []
    const rows = section.rows.slice(0, left)
    left -= rows.length
    return rows.length ? [{ title: section.title, rows }] : []
  })
}

export interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  session: Session
  current: CurrentProject
  ctx: IntentContext
  frecency: FrecencyStore | undefined
  /** 按账号 + 单位区分的最近访问 */
  scope: string
  go: PaletteIo['go']
  switchProject: PaletteIo['switchProject']
  onIntent: (intent: Intent) => void
  setTheme: PaletteIo['setTheme']
  setMotion: PaletteIo['setMotion']
}

/**
 * 万能搜索框：⌘K 或顶栏凹槽打开。
 * - 空输入：最近访问 + 常用动作；
 * - 输入名字：按类型列出对象；输入要做的事：列出动作；
 * - 都没有时交给原有的本地意图引擎（一句话）；
 * - 仍然没有时，就地给「新建 xxx」；
 * - 越权与平台专属项在过滤层去掉，不显示成灰色不可点。
 */
export function CommandPalette({
  open,
  onOpenChange,
  session,
  current,
  ctx,
  frecency,
  scope,
  go,
  switchProject,
  onIntent,
  setTheme,
  setMotion,
}: CommandPaletteProps) {
  const p = usePresets()
  const bp = useBreakpoint()
  const mobile = bp === 'mobile'
  const listId = useId()
  const returnTo = useRef<HTMLElement | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  /** 选了动作/对象后的短暂窗口内不把落地页记成"最近访问"，让刚选的对象留在最上面 */
  const suppressPageRecordUntil = useRef(0)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [engine, setEngine] = useState<IntentEngine>()
  const [confirming, setConfirming] = useState<Intent | null>(null)
  const pathname = useRouterState({ select: (s) => s.location.pathname })

  const access = useMemo<PaletteAccess>(
    () => ({
      permissions: new Set(session.permissions),
      platform: isPlatformSession(session),
      // 和侧栏 navForLayer 同口径：系统动作只在系统层出现，项目层只给项目动作
      system: showSystemNav(session),
      canEnterSystem: canEnterSystem(session),
      projectId: current.project?.id,
    }),
    [
      session.permissions,
      session.tenant.kind,
      session.access?.level,
      session.access?.canEnterSystem,
      current.project?.id,
    ],
  )
  const actions = useMemo(() => visibleActions(ACTIONS, access), [access])
  const entities = usePaletteEntities(open, session, current, go, switchProject)
  const recent = useRecent(scope)

  const io = useMemo<PaletteIo>(
    () => ({
      projectId: current.project?.id,
      query,
      go,
      switchProject,
      setTheme,
      setMotion,
    }),
    [current.project?.id, query, go, switchProject, setTheme, setMotion],
  )

  useEffect(() => {
    if (!open) return
    returnTo.current = document.activeElement as HTMLElement | null
    let alive = true
    void loadIntentEngine().then(({ engine: e }) => {
      if (alive) setEngine(e)
    })
    return () => {
      alive = false
    }
  }, [open])

  useEffect(() => {
    if (open) return
    setQuery('')
    setActive(0)
    setConfirming(null)
  }, [open])

  // 最近访问：页面入口按路由记（不打开面板也记），对象与动作在选择时记
  useEffect(() => {
    if (Date.now() < suppressPageRecordUntil.current) return
    const nav = navActionForPath(actions, pathname)
    if (nav) recordRecent(scope, { key: `action:${nav.id}`, at: Date.now() })
  }, [actions, pathname, scope])

  const byKey = useMemo(() => {
    const map = new Map<string, Row>()
    for (const action of actions) map.set(`action:${action.id}`, actionRow(action))
    for (const entity of entities) map.set(entity.key, entityRow(entity))
    return map
  }, [actions, entities])

  const recentRows = useMemo(() => {
    const out: Row[] = []
    for (const entry of recent) {
      const row = byKey.get(entry.key)
      if (row) out.push(row)
      if (out.length >= 6) break
    }
    return out
  }, [recent, byKey])

  const emptySections = useMemo((): Section[] => {
    const recentKeys = new Set(recentRows.map((r) => r.key))
    const pinned = actions
      .filter((a) => a.pinned && !recentKeys.has(`action:${a.id}`))
      .slice(0, 10)
      .map(actionRow)
    return [
      ...(recentRows.length ? [{ title: '最近访问', rows: recentRows }] : []),
      ...(pinned.length ? [{ title: '常用', rows: pinned }] : []),
    ]
  }, [actions, recentRows])

  const direct = useMemo(() => directSections(query, actions, entities), [query, actions, entities])

  const intent = useMemo((): {
    sections: Section[]
    top: Intent | undefined
    parse: ParseResult | undefined
  } => {
    if (!engine || !normalizeText(query) || direct.length)
      return { sections: [], top: undefined, parse: undefined }
    let parsed: ParseResult
    try {
      parsed = engine.parseSync(query, ctx)
    } catch {
      return { sections: [], top: undefined, parse: undefined }
    }
    const allowed = parsed.intents.filter((i) => !i.denied)
    if (!allowed.length) return { sections: [], top: undefined, parse: parsed }
    const shown = (
      parsed.clarify
        ? allowed.slice(0, 3)
        : allowed.filter((i) => i === parsed.top || !i.missing?.length).slice(0, 5)
    ).map(intentRow)
    const top =
      parsed.top && allowed.includes(parsed.top) && !parsed.clarify ? parsed.top : undefined
    return {
      sections: shown.length ? [{ title: parsed.clarify ? '你是想' : '结果', rows: shown }] : [],
      top,
      parse: parsed,
    }
  }, [engine, query, ctx, direct.length])

  // 意图引擎只给出模糊候选（或在问"你是想"）时，仍然把「新建」摆在后面，
  // 免得用户输入一个还不存在的点位名，只看到"把点位移到"这种弱候选。
  const weakIntent = !intent.parse || intent.parse.clarify || !intent.top
  const creates = useMemo(
    () =>
      normalizeText(query) && !direct.length && weakIntent
        ? createActionsFor(query, pathname, access).map((action) => ({
            ...actionRow(action),
            kind: 'create' as const,
          }))
        : [],
    [query, direct.length, weakIntent, pathname, access],
  )

  const sections = useMemo((): Section[] => {
    if (!normalizeText(query)) return emptySections
    if (direct.length) return direct
    return [...intent.sections, ...(creates.length ? [{ title: '新建', rows: creates }] : [])]
  }, [query, emptySections, direct, intent.sections, creates])

  const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections])
  const currentIndex = rows.length ? Math.min(active, rows.length - 1) : -1
  const currentRow = currentIndex >= 0 ? rows[currentIndex] : undefined

  useEffect(() => {
    if (currentRow)
      document.getElementById(`${listId}-${currentRow.key}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [currentRow, listId])

  const finishIntent = (intentToRun: Intent) => {
    frecency?.record(intentToRun, new Date())
    onOpenChange(false)
    onIntent(intentToRun)
  }

  const run = (row: Row) => {
    if (row.intent) {
      if (row.intent.confirm) {
        setConfirming(row.intent)
        return
      }
      finishIntent(row.intent)
      return
    }
    if (row.kind === 'action' || row.kind === 'entity')
      recordRecent(scope, { key: row.key, at: Date.now() })
    suppressPageRecordUntil.current = Date.now() + 1_500
    onOpenChange(false)
    if (row.action) row.action.run(io)
    else row.entity?.run(io)
  }

  const move = (delta: number) => {
    if (!rows.length) return
    setActive((i) => {
      const from = Math.min(i, rows.length - 1)
      return (from + delta + rows.length) % rows.length
    })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      move(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      move(-1)
    } else if (e.key === 'Enter' && currentRow) {
      e.preventDefault()
      run(currentRow)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onOpenChange(false)
    }
  }

  const close = () => onOpenChange(false)

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <D.Portal forceMount>
            <D.Overlay asChild forceMount>
              <motion.div
                variants={p.overlay}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="fixed inset-0 z-(--zj-z-overlay) bg-surface-overlay will-change-transform"
              />
            </D.Overlay>
            <div
              className={cx(
                'pointer-events-none fixed inset-0 z-(--zj-z-modal) flex',
                mobile ? 'flex-col' : 'justify-center px-4 pt-16 tablet:pt-24',
              )}
            >
              <D.Content
                asChild
                forceMount
                aria-describedby={undefined}
                onCloseAutoFocus={(e) => {
                  if (returnTo.current?.isConnected) {
                    e.preventDefault()
                    returnTo.current.focus()
                  }
                }}
              >
                <motion.div
                  variants={mobile ? p.sheetBottom : p.dialog}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  data-testid="zj-palette"
                  data-variant={mobile ? 'sheet' : 'dialog'}
                  className={cx(
                    'pointer-events-auto flex flex-col overflow-hidden bg-surface-card text-text-primary outline-hidden',
                    mobile
                      ? 'h-dvh w-full'
                      : 'h-fit max-h-(--zj-layout-dialog) w-full max-w-(--zj-layout-palette) rounded-panel border border-line-hairline shadow-lg',
                  )}
                >
                  <D.Title className="sr-only">命令面板</D.Title>
                  <div className="flex h-(--zj-control-lg) shrink-0 items-center gap-3 border-b border-line-hairline px-4">
                    <Search {...icon} aria-hidden className="shrink-0 text-text-muted" />
                    <input
                      ref={inputRef}
                      role="combobox"
                      aria-expanded
                      aria-controls={listId}
                      aria-autocomplete="list"
                      aria-label="搜索或输入命令"
                      aria-activedescendant={currentRow ? `${listId}-${currentRow.key}` : undefined}
                      value={query}
                      placeholder="搜索"
                      onChange={(e) => {
                        setQuery(e.target.value)
                        setActive(0)
                        setConfirming(null)
                      }}
                      onKeyDown={onKeyDown}
                      className="h-full w-full min-w-0 bg-transparent text-body-large outline-hidden placeholder:text-text-muted"
                    />
                    {mobile ? (
                      <button
                        type="button"
                        aria-label="关闭搜索"
                        onClick={close}
                        className="-mr-2 flex size-12 shrink-0 items-center justify-center rounded-control text-text-muted"
                      >
                        <X {...icon} aria-hidden />
                      </button>
                    ) : (
                      <Kbd keys={['esc']} />
                    )}
                  </div>

                  {confirming ? (
                    <Confirm
                      intent={confirming}
                      onCancel={() => {
                        setConfirming(null)
                        inputRef.current?.focus()
                      }}
                      onConfirm={() => finishIntent(confirming)}
                    />
                  ) : (
                    <>
                      {intent.top && !confirming && (
                        <p
                          data-testid="zj-understood"
                          className="flex items-baseline gap-2 border-b border-line-hairline px-4 py-2 text-small text-text-secondary"
                        >
                          <span className="shrink-0 text-text-muted">理解为</span>
                          <span className="min-w-0 flex-1 truncate text-text-primary">
                            {intent.top.explanation}
                          </span>
                        </p>
                      )}
                      <div
                        role="listbox"
                        id={listId}
                        aria-label="搜索结果"
                        className="min-h-0 flex-1 overflow-y-auto p-2"
                      >
                        {sections.length === 0 ? (
                          <p className="px-2 py-6 text-center text-body text-text-secondary">
                            {normalizeText(query) ? `没有找到「${query}」` : null}
                          </p>
                        ) : (
                          sections.map((section) => (
                            // biome-ignore lint/a11y/useSemanticElements: 结果分组不是表单，用 listbox 的 group 语义
                            <div
                              key={section.title}
                              role="group"
                              aria-label={section.title}
                              className="pb-2 last:pb-0"
                            >
                              <p className="px-2 pt-2 pb-1 text-caption text-text-muted">
                                {section.title}
                              </p>
                              {section.rows.map((row) => (
                                <Option
                                  key={row.key}
                                  id={`${listId}-${row.key}`}
                                  row={row}
                                  active={row === currentRow}
                                  onHover={() => setActive(rows.indexOf(row))}
                                  onPick={() => run(row)}
                                />
                              ))}
                            </div>
                          ))
                        )}
                      </div>
                      {!mobile && (
                        <div className="flex shrink-0 items-center gap-4 border-t border-line-hairline px-4 py-2 text-caption text-text-muted">
                          <span className="inline-flex items-center gap-1">
                            <Kbd keys={['up']} />
                            <Kbd keys={['down']} />
                            选择
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Kbd keys={['enter']} />
                            执行
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </motion.div>
              </D.Content>
            </div>
          </D.Portal>
        )}
      </AnimatePresence>
    </D.Root>
  )
}

function Option({
  id,
  row,
  active,
  onHover,
  onPick,
}: {
  id: string
  row: Row
  active: boolean
  onHover: () => void
  onPick: () => void
}) {
  const Icon = row.icon
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: 上下键与回车由输入框统一处理
    // biome-ignore lint/a11y/useFocusableInteractive: 选项通过 aria-activedescendant 由输入框代持焦点
    <div
      id={id}
      role="option"
      aria-selected={active}
      onPointerMove={onHover}
      onClick={onPick}
      className={cx(
        'flex min-h-(--zj-control-lg) cursor-default items-center gap-3 rounded-control px-2 py-2 text-body transition-colors',
        active ? 'bg-surface-hover text-text-primary' : 'text-text-secondary',
      )}
    >
      <Icon {...icon} aria-hidden className="shrink-0 text-text-muted" />
      <span className="min-w-0 flex-1 truncate">{row.label}</span>
      {row.meta && (
        <span className="max-w-24 shrink-0 truncate text-small text-text-muted">{row.meta}</span>
      )}
      {active && <CornerDownLeft {...icon} aria-hidden className="shrink-0 text-text-muted" />}
    </div>
  )
}

function Confirm({
  intent,
  onCancel,
  onConfirm,
}: {
  intent: Intent
  onCancel: () => void
  onConfirm: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => cancelRef.current?.focus(), [])
  return (
    <div role="alertdialog" aria-label="确认操作" className="flex flex-col gap-4 p-6">
      <div className="flex items-start gap-3">
        <TriangleAlert {...icon} aria-hidden className="mt-1 shrink-0 text-status-warning" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-title text-text-primary">确认{intent.explanation}？</p>
          <p className="text-small text-text-muted">
            这是会改变权限或数据的操作；确认后会进入对应页面完成，敏感操作还会要求二次验证
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          className="h-(--zj-control-md) rounded-control px-3 text-body text-text-secondary hover:bg-surface-hover"
        >
          返回
        </button>
        <ObjButton size="sm" variant="danger" onPress={onConfirm}>
          确认
        </ObjButton>
      </div>
    </div>
  )
}
