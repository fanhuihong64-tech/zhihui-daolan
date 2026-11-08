import { useMutation } from '@tanstack/react-query'
import type { Space } from '@zhijing/contract'
import { Badge, Button, cx, EmptyState, Field, Input, icon, iconLg, Select } from '@zhijing/ui'
import { Accessibility, MessageCircleQuestion, Send } from 'lucide-react'
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { api, assetUrl } from '../../api/client.ts'
import { useDeviceSlots, useSpaces } from '../../api/queries.ts'
import { MapMarker } from '../map-marker.tsx'
import { toUserMessage } from '../states.tsx'
import { Highlighted, INTENT_LABEL, KIND_LABEL, VIA_LABEL } from './shared.tsx'

type Answer = Awaited<ReturnType<typeof api.knowledge.ask>>

/** 没问过时给的起手问句：覆盖找设施、开放时间、转人工三类，不带具体地名 */
const STARTERS = ['最近的厕所在哪', '附近有母婴室吗', '几点关门', '我要找工作人员']

const ROLE_LABEL: Record<Answer['pois'][number]['role'], string> = {
  target: '目的地',
  alternative: '备选',
  help: '求助点',
}

function formatMeters(m: number | null): string | null {
  if (m === null) return null
  return m < 1000 ? `${Math.round(m)} 米` : `${(m / 1000).toFixed(1)} 公里`
}

function formatWalk(s: number | null): string | null {
  if (s === null) return null
  return s < 60 ? '步行不到 1 分钟' : `步行约 ${Math.ceil(s / 60)} 分钟`
}

/**
 * 问答试验台：以某个设备位为「您在这里」，看问答引擎怎么理解问句、答什么、走哪条路、引了哪些资料。
 * 和终端「空间 AI 向导」用同一个接口与同一种回答结构；不依赖模型。
 */
export function AskBench({
  projectId,
  initialQuestion,
  initialSlot,
}: {
  projectId: string
  initialQuestion?: string | undefined
  initialSlot?: string | undefined
}) {
  const slots = useDeviceSlots(projectId)
  const spaces = useSpaces(projectId)
  const [question, setQuestion] = useState(initialQuestion ?? '')
  const [slotId, setSlotId] = useState(initialSlot ?? '')

  const ask = useMutation({
    mutationFn: (q: string) =>
      api.knowledge.ask({ projectId, question: q, ...(slotId ? { slotId } : {}) }),
  })

  const run = (q: string) => {
    const text = q.trim()
    if (!text) return
    setQuestion(text)
    ask.mutate(text)
  }

  // 从 ⌘K 带着问题进来：自动问一次
  const autoRan = useRef(false)
  useEffect(() => {
    if (autoRan.current || !initialQuestion?.trim()) return
    autoRan.current = true
    ask.mutate(initialQuestion.trim())
  }, [initialQuestion, ask])

  const placed = (slots.data ?? []).filter((s) => s.position)
  const slotOptions = [
    { value: '', label: '不指定位置' },
    ...placed.map((s) => ({ value: s.id, label: s.name })),
  ]
  const answer = ask.data
  const suggestions = answer?.suggestions.length ? answer.suggestions : STARTERS

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    run(question)
  }

  return (
    <div className="grid grid-cols-1 items-start gap-6 desktop:grid-cols-5">
      <div className="flex min-w-0 flex-col gap-6 desktop:col-span-2">
        <form
          onSubmit={onSubmit}
          aria-label="提问"
          className="flex flex-col gap-4 rounded-card border border-line-hairline bg-surface-card p-4"
        >
          <Field label="游客问句">
            <Input
              value={question}
              maxLength={200}
              placeholder="比如：最近的厕所在哪"
              onChange={(e) => setQuestion(e.target.value)}
            />
          </Field>
          <Field
            label="您在这里"
            hint={
              placed.length
                ? '按这个设备位在底图上的位置算距离与路线'
                : '还没有摆到底图上的设备位，距离与路线算不出来'
            }
          >
            <Select
              options={slotOptions}
              value={slotId}
              onValueChange={setSlotId}
              disabled={!placed.length}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => run(s)}
                className="rounded-round border border-line-hairline px-3 py-1 text-small text-text-secondary transition-colors hover:border-line-strong hover:text-text-primary"
              >
                {s}
              </button>
            ))}
          </div>
          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              loading={ask.isPending}
              disabled={!question.trim()}
              leading={<Send {...icon} aria-hidden />}
            >
              问一下
            </Button>
          </div>
        </form>
        {answer && (
          <div className="hidden desktop:block">
            <Understanding answer={answer} />
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-6 desktop:col-span-3">
        {ask.isError ? (
          <div
            role="alert"
            className="rounded-card border border-line-hairline bg-status-danger-subtle px-4 py-3 text-small text-status-danger"
          >
            没问成：{toUserMessage(ask.error)}
          </div>
        ) : !answer ? (
          <EmptyState
            icon={<MessageCircleQuestion {...iconLg} aria-hidden />}
            title="问一句试试"
            description="选好「您在这里」再提问，能看到引擎怎么理解问句、走哪条路、引了哪些资料。"
          />
        ) : (
          <>
            <AnswerCard answer={answer} />
            <RouteMap answer={answer} spaces={spaces.data ?? []} />
            <Sources answer={answer} />
          </>
        )}
      </div>

      {/* 手机与平板：理解结果排在回答后面；桌面放在提问框下面 */}
      {answer && (
        <div className="min-w-0 desktop:hidden">
          <Understanding answer={answer} />
        </div>
      )}
    </div>
  )
}

function Understanding({ answer }: { answer: Answer }) {
  const u = answer.understanding
  const rows: { label: string; value: string }[] = [
    {
      label: '意图',
      value: `${INTENT_LABEL[u.intent] ?? u.intent} · ${Math.round(u.confidence * 100)}%`,
    },
    ...(u.facility ? [{ label: '设施', value: u.facility.word }] : []),
    ...(u.place
      ? [
          {
            label: '匹配地点',
            value: `${u.place.name}（按${VIA_LABEL[u.place.via] ?? u.place.via}匹配「${u.place.matched}」）`,
          },
        ]
      : []),
    ...(u.terms.length ? [{ label: '检索词', value: u.terms.join('、') }] : []),
  ]
  return (
    <section
      aria-label="理解结果"
      className="rounded-card border border-line-hairline bg-surface-card p-4"
    >
      <h2 className="text-body font-medium text-text-primary">怎么理解的</h2>
      <dl className="mt-3 flex flex-col gap-2 text-small">
        {rows.map((r) => (
          <div key={r.label} className="flex gap-4">
            <dt className="w-16 shrink-0 text-text-muted">{r.label}</dt>
            <dd className="min-w-0 text-text-primary">{r.value}</dd>
          </div>
        ))}
        {u.accessible && (
          <div className="flex gap-4">
            <dt className="w-16 shrink-0 text-text-muted">要求</dt>
            <dd className="flex items-center gap-1 text-text-primary">
              <Accessibility {...icon} aria-hidden />
              无障碍
            </dd>
          </div>
        )}
      </dl>
      {u.trace.length > 0 && (
        <ol
          aria-label="推理轨迹"
          className="mt-4 flex flex-col gap-1 border-t border-line-hairline pt-3 text-caption text-text-secondary"
        >
          {u.trace.map((t, i) => (
            <li key={i} className="flex gap-2">
              <span className="w-4 shrink-0 text-right text-text-muted font-mono tabular-nums">
                {i + 1}
              </span>
              <span className="min-w-0">{t}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function AnswerCard({ answer }: { answer: Answer }) {
  return (
    <section
      aria-label="回答"
      className="rounded-card border border-line-hairline bg-surface-card p-4"
    >
      <div className="flex items-center gap-2 text-caption text-text-muted">
        <span>回答</span>
        {answer.slot && <span>· 从「{answer.slot.name}」出发</span>}
        <span className="ml-auto">{answer.provider === 'rules' ? '规则引擎' : '规则 + 模型'}</span>
      </div>
      <p className="mt-2 text-body-large text-text-primary" data-testid="ask-answer">
        {answer.text}
      </p>
      {answer.pois.length > 0 && (
        <ul className="mt-4 flex flex-col divide-y divide-line-hairline border-t border-line-hairline">
          {answer.pois.map((p) => {
            const dist = [formatMeters(p.meters), formatWalk(p.seconds)].filter(Boolean).join(' · ')
            return (
              <li key={`${p.role}-${p.poiId}`} className="flex items-center gap-3 py-2 text-small">
                <Badge tone={p.role === 'target' ? 'info' : 'neutral'}>{ROLE_LABEL[p.role]}</Badge>
                <span className="min-w-0 flex-1 truncate text-text-primary">{p.name}</span>
                <span className="shrink-0 text-text-secondary font-mono tabular-nums">
                  {p.reachable ? dist || '—' : '路网不通'}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** 小地图：裁到路线与「您在这里」周围，底图去饱和，路线石青描边，您在这里朱砂 */
function RouteMap({ answer, spaces }: { answer: Answer; spaces: readonly Space[] }) {
  const space = spaces.find((s) => s.id === answer.spaceId)
  const basemap = space?.basemap ?? null
  const route = answer.route
  const here =
    answer.slot && answer.slot.x !== null && answer.slot.y !== null
      ? ([answer.slot.x, answer.slot.y] as const)
      : null

  const crop = useMemo(() => {
    if (!basemap) return null
    const pts: (readonly [number, number])[] = [...(route?.points ?? [])]
    if (here) pts.push(here)
    const W = basemap.width
    const H = basemap.height
    if (!pts.length) return { x: 0, y: 0, w: W, h: H }
    let minX = Math.min(...pts.map((p) => p[0]))
    let maxX = Math.max(...pts.map((p) => p[0]))
    let minY = Math.min(...pts.map((p) => p[1]))
    let maxY = Math.max(...pts.map((p) => p[1]))
    // 留边，并且不小于底图的四分之一，免得一条短路线放得太大看不出位置
    const padX = Math.max((maxX - minX) * 0.25, W * 0.08)
    const padY = Math.max((maxY - minY) * 0.25, H * 0.08)
    minX -= padX
    maxX += padX
    minY -= padY
    maxY += padY
    let w = Math.max(maxX - minX, W / 4)
    let h = Math.max(maxY - minY, H / 4)
    // 画幅固定 4:3
    if (w / h > 4 / 3) h = (w * 3) / 4
    else w = (h * 4) / 3
    w = Math.min(w, W)
    h = Math.min(h, H)
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const x = Math.min(Math.max(cx - w / 2, 0), W - w)
    const y = Math.min(Math.max(cy - h / 2, 0), H - h)
    return { x, y, w, h }
  }, [basemap, route, here])

  // 没有路线（资料类回答）就不放地图，免得只剩一个孤零零的「您在这里」
  if (!basemap || !crop || !route) return null
  const pct = (px: number, py: number) => ({
    left: `${((px - crop.x) / crop.w) * 100}%`,
    top: `${((py - crop.y) / crop.h) * 100}%`,
  })
  const target = route.points.at(-1)
  const targetName = answer.pois.find((p) => p.poiId === route.poiId)?.name
  const facts = [
    formatMeters(route.meters),
    formatWalk(route.seconds),
    route.hasStairs ? '有台阶' : null,
    route.accessible ? '无障碍可达' : null,
  ].filter(Boolean)

  return (
    <section
      aria-label="路线"
      className="overflow-hidden rounded-card border border-line-hairline bg-surface-card"
    >
      <div
        className="relative w-full overflow-hidden bg-surface-raised"
        style={{ aspectRatio: `${crop.w} / ${crop.h}` }}
        data-testid="ask-map"
      >
        <img
          src={assetUrl(basemap.assetId)}
          alt={`${space?.name.zh ?? '底图'}局部`}
          draggable={false}
          className="pointer-events-none absolute block max-w-none saturate-50"
          style={{
            width: `${(basemap.width / crop.w) * 100}%`,
            left: `${(-crop.x / crop.w) * 100}%`,
            top: `${(-crop.y / crop.h) * 100}%`,
          }}
        />
        {route.points.length > 1 && (
          <svg
            aria-hidden
            viewBox={`${crop.x} ${crop.y} ${crop.w} ${crop.h}`}
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 size-full overflow-visible"
            data-testid="ask-route"
          >
            <polyline
              points={route.points.map(([x, y]) => `${x},${y}`).join(' ')}
              vectorEffect="non-scaling-stroke"
              className="fill-none stroke-(--zj-map-marker-route-stroke)"
              strokeWidth={4}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </svg>
        )}
        {target && (
          <span
            className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center"
            style={pct(target[0], target[1])}
          >
            <MapMarker kind="selected" />
            {targetName && (
              <span className="absolute left-full ml-1 rounded-tag border border-line-hairline bg-surface-card px-2 py-1 text-caption whitespace-nowrap text-text-primary shadow-sm">
                {targetName}
              </span>
            )}
          </span>
        )}
        {here && (
          <span
            className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center"
            style={pct(here[0], here[1])}
          >
            <MapMarker kind="you-are-here" />
            <span className="absolute left-full ml-1 rounded-tag bg-accent-fill px-2 py-1 text-caption whitespace-nowrap text-accent-on-fill">
              您在这里
            </span>
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-small text-text-secondary">
        {facts.map((f) => (
          <span key={f} className="font-mono tabular-nums">
            {f}
          </span>
        ))}
        {answer.slot && !answer.slot.onNetwork && (
          <span className="text-status-warning">设备位不在路网上，按最近的路口出发</span>
        )}
      </div>
    </section>
  )
}

function Sources({ answer }: { answer: Answer }) {
  return (
    <section
      aria-label="引用资料"
      className="rounded-card border border-line-hairline bg-surface-card p-4"
    >
      <div className="flex items-baseline gap-2">
        <h2 className="text-body font-medium text-text-primary">引用资料</h2>
        <span className="text-caption text-text-muted">
          {answer.embedding.configured
            ? `关键词 + 向量（${answer.embedding.model ?? answer.embedding.provider ?? '已配置'}）`
            : '仅关键词检索，未配置向量'}
        </span>
      </div>
      {answer.sources.length === 0 ? (
        <p className="mt-2 text-small text-text-muted">这次回答没有引用知识库。</p>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-line-hairline">
          {answer.sources.map((s) => (
            <li key={s.chunkId} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <div className="flex items-center gap-2 text-small">
                <Badge>{KIND_LABEL[s.kind]}</Badge>
                <span className="min-w-0 flex-1 truncate font-medium text-text-primary">
                  {s.title}
                  {s.heading ? <span className="text-text-muted"> · {s.heading}</span> : null}
                </span>
                {s.bm25 !== null && (
                  <span className="shrink-0 text-caption text-text-muted font-mono tabular-nums">
                    BM25 {s.bm25.toFixed(2)}
                  </span>
                )}
              </div>
              <Highlighted segments={s.segments} className={cx('line-clamp-2')} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
