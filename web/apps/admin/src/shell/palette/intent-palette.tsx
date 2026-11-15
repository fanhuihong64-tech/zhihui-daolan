import type { Intent, IntentObject } from '@zhijing/contract'
import type { FrecencyStore, IntentContext, IntentEngine, ParseResult } from '@zhijing/intent'
import { Button, cx, icon, Kbd, Skeleton, usePresets } from '@zhijing/ui'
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
  MapPin,
  MapPinned,
  Moon,
  Palette,
  ScrollText,
  Search,
  Send,
  ShieldCheck,
  TriangleAlert,
  Users,
  Waves,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { Dialog as D } from 'radix-ui'
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ObjButton } from '../../objects/components.tsx'
import { UNAVAILABLE } from './execute.ts'

const OBJECT_ICON: Record<IntentObject, typeof Search> = {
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
  terminal: Palette,
  phrasebook: Languages,
  assist: LifeBuoy,
}

const SLOT_LABEL: Record<string, string> = {
  project: '项目',
  space: '空间',
  poi: '点位',
  device: '设备',
  member: '成员',
  role: '角色',
  value: '取值',
}

/** 面板里的一行：意图 + 不能执行的原因（无权限、功能未上线、缺槽位） */
interface Row {
  key: string
  intent: Intent
  blocked?: string
}

let enginePromise:
  | Promise<{ engine: IntentEngine; mod: typeof import('@zhijing/intent') }>
  | undefined

/** 意图引擎按需加载（含拼音字典，单独一个包）；外壳空闲时预取 */
export function loadIntentEngine() {
  enginePromise ??= import('@zhijing/intent').then((mod) => ({
    engine: mod.createIntentEngine(),
    mod,
  }))
  return enginePromise
}

function toRows(intents: readonly Intent[], prefix: string): Row[] {
  return intents.map((intent, i) => {
    const unavailable = UNAVAILABLE[intent.action]
    const blocked =
      intent.denied ??
      unavailable ??
      (intent.missing?.length
        ? `还缺${intent.missing.map((m) => SLOT_LABEL[m] ?? m).join('、')}，请说具体一些`
        : undefined)
    return { key: `${prefix}-${i}-${intent.action}`, intent, ...(blocked ? { blocked } : {}) }
  })
}

export interface IntentPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  ctx: IntentContext
  frecency: FrecencyStore | undefined
  /** 空输入时列出的页面与常用动作 */
  suggestions: readonly Intent[]
  onExecute: (intent: Intent) => void
}

/**
 * ⌘K：一句话 → 意图。
 * - 置信够高：首行高亮，上方写「理解为：…」，回车执行；
 * - 置信不够或有歧义：写"没完全理解，你是想："，列 2–3 个候选，必须用方向键或点击选，回车不会替你挑；
 * - 危险动作（删除、发布、重启、改角色、停用）先二次确认；
 * - 无权限、功能未上线、缺槽位的候选置灰并写明原因。
 */
export function IntentPalette({
  open,
  onOpenChange,
  ctx,
  frecency,
  suggestions,
  onExecute,
}: IntentPaletteProps) {
  const p = usePresets()
  const listId = useId()
  const [query, setQuery] = useState('')
  const [engine, setEngine] = useState<IntentEngine | undefined>()
  const [active, setActive] = useState(0)
  const [confirming, setConfirming] = useState<Intent | null>(null)
  const returnTo = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    returnTo.current = document.activeElement as HTMLElement | null
    let alive = true
    void loadIntentEngine().then(({ engine: e }) => alive && setEngine(e))
    return () => {
      alive = false
    }
  }, [open])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setActive(0)
      setConfirming(null)
    }
  }, [open])

  const result: ParseResult | undefined = useMemo(
    () => (engine && query.trim() ? engine.parseSync(query, ctx) : undefined),
    [engine, query, ctx],
  )

  const recent = useMemo(() => (frecency ? frecency.recent(ctx.now, 4) : []), [frecency, ctx.now])
  const sections = useMemo((): { title: string; rows: Row[] }[] => {
    if (!query.trim()) {
      const recentKeys = new Set(recent.map((r) => r.action))
      return [
        ...(recent.length ? [{ title: '最近使用', rows: toRows(recent, 'r') }] : []),
        {
          title: '页面与常用',
          rows: toRows(
            suggestions.filter((s) => !recentKeys.has(s.action) || s.action.endsWith('.set')),
            's',
          ),
        },
      ]
    }
    if (!result) return []
    if (result.clarify) {
      const options = result.intents.filter((i) => !i.denied).slice(0, 3)
      const denied = result.intents.filter((i) => i.denied).slice(0, 1)
      return options.length || denied.length
        ? [{ title: '没完全理解，你是想', rows: toRows([...options, ...denied], 'c') }]
        : []
    }
    // 有把握时，缺槽位的弱候选（"打开设备，还缺设备"）只是噪音，不列
    const shown = result.intents.filter((i) => i === result.top || !i.missing?.length)
    return [{ title: '结果', rows: toRows(shown.slice(0, 6), 'q') }]
  }, [query, result, recent, suggestions])

  const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections])
  const clarify = Boolean(query.trim() && result?.clarify)
  // 澄清时不预选：用户必须自己挑
  const effectiveActive = clarify && active === 0 && rows.length > 0 ? -1 : active
  const current = effectiveActive >= 0 ? rows[effectiveActive] : undefined
  const top = !clarify && query.trim() ? result?.top : undefined

  useEffect(() => {
    if (current)
      document.getElementById(`${listId}-${current.key}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [current, listId])

  const run = (row: Row) => {
    if (row.blocked) return
    if (row.intent.confirm) {
      setConfirming(row.intent)
      return
    }
    finish(row.intent)
  }
  const finish = (intent: Intent) => {
    frecency?.record(intent, new Date())
    onOpenChange(false)
    onExecute(intent)
  }

  const move = (delta: number) => {
    if (!rows.length) return
    setActive((i) => {
      const from = clarify && i === 0 && effectiveActive === -1 ? (delta > 0 ? -1 : 0) : i
      return (from + delta + rows.length) % rows.length
    })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      move(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      move(-1)
    } else if (e.key === 'Enter' && current && !e.nativeEvent.isComposing) {
      e.preventDefault()
      run(current)
    }
  }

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
            <div className="pointer-events-none fixed inset-0 z-(--zj-z-modal) flex justify-center px-4 pt-16 tablet:pt-24">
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
                  variants={p.dialog}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  data-testid="zj-palette"
                  className="pointer-events-auto flex h-fit max-h-(--zj-layout-dialog) w-full max-w-(--zj-layout-palette) flex-col overflow-hidden rounded-panel border border-line-hairline bg-surface-card text-text-primary shadow-lg outline-hidden"
                >
                  <D.Title className="sr-only">命令面板</D.Title>
                  {confirming ? (
                    <Confirm
                      intent={confirming}
                      onCancel={() => setConfirming(null)}
                      onConfirm={() => finish(confirming)}
                    />
                  ) : (
                    <>
                      <div className="flex h-(--zj-control-lg) shrink-0 items-center gap-3 border-b border-line-hairline px-4">
                        <Search {...icon} aria-hidden className="shrink-0 text-text-muted" />
                        <input
                          role="combobox"
                          aria-expanded
                          aria-controls={listId}
                          aria-autocomplete="list"
                          aria-label="搜索或输入命令"
                          aria-activedescendant={current ? `${listId}-${current.key}` : undefined}
                          value={query}
                          placeholder="搜索，或直接说：列出离线设备"
                          onChange={(e) => {
                            setQuery(e.target.value)
                            setActive(0)
                          }}
                          onKeyDown={onKeyDown}
                          className="h-full w-full min-w-0 bg-transparent text-body-large outline-hidden placeholder:text-text-muted"
                        />
                        <Kbd keys={['esc']} />
                      </div>
                      {top && (
                        <p
                          data-testid="zj-understood"
                          className="flex items-baseline gap-2 border-b border-line-hairline px-4 py-2 text-small text-text-secondary"
                        >
                          <span className="shrink-0 text-text-muted">理解为</span>
                          <span className="min-w-0 flex-1 text-text-primary">
                            {top.explanation}
                          </span>
                          <span
                            className="shrink-0 font-mono text-caption text-text-muted tabular-nums"
                            title="置信度"
                          >
                            {Math.round(top.confidence * 100)}%
                          </span>
                        </p>
                      )}
                      <div
                        role="listbox"
                        id={listId}
                        aria-label="候选"
                        className="min-h-0 overflow-y-auto p-2"
                      >
                        {!engine && query.trim() && (
                          <div aria-busy className="flex flex-col gap-2 px-2 py-3">
                            <Skeleton className="w-1/2" />
                            <Skeleton className="w-1/3" />
                          </div>
                        )}
                        {engine && query.trim() && rows.length === 0 && (
                          <div className="flex flex-col gap-1 px-2 py-6 text-center">
                            <p className="text-body text-text-secondary">没有理解"{query}"</p>
                            <p className="text-small text-text-muted">
                              试试"去示例项目看看点位""上周的审计日志""深色模式"，或直接输入项目、设备名称
                            </p>
                          </div>
                        )}
                        {sections.map((section) => (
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
                                active={row === current}
                                onHover={() => setActive(rows.indexOf(row))}
                                onPick={() => run(row)}
                              />
                            ))}
                          </div>
                        ))}
                      </div>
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
                        <span className="ml-auto hidden tablet:inline">
                          本地理解，不上传你的输入
                        </span>
                      </div>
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
  const Icon = OBJECT_ICON[row.intent.object] ?? Search
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      aria-disabled={row.blocked ? true : undefined}
      onPointerMove={onHover}
      onClick={onPick}
      className={cx(
        'flex min-h-(--zj-control-lg) cursor-default items-center gap-3 rounded-control px-2 py-2 text-body transition-colors',
        active ? 'bg-surface-hover text-text-primary' : 'text-text-secondary',
        row.blocked && 'opacity-60',
      )}
    >
      <Icon {...icon} aria-hidden className="shrink-0 text-text-muted" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{row.intent.explanation}</span>
        {row.blocked && <span className="text-small text-text-muted">{row.blocked}</span>}
      </span>
      {row.intent.confirm && !row.blocked && (
        <span className="shrink-0 text-caption text-text-muted">需确认</span>
      )}
      {active && !row.blocked && (
        <CornerDownLeft {...icon} aria-hidden className="shrink-0 text-text-muted" />
      )}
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
        <Button ref={cancelRef} variant="ghost" onClick={onCancel}>
          返回
        </Button>
        <ObjButton size="sm" variant="danger" onPress={onConfirm}>
          确认
        </ObjButton>
      </div>
    </div>
  )
}
