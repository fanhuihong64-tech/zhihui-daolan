import type { DeviceSlot, Poi } from '@zhijing/contract'
import {
  chainOf,
  componentEdgesOf,
  edgeLengthMeters,
  edgeLengthPx,
  formatWalkMinutes,
  indexNodes,
  issueSeverity,
  type Pt,
  type RouteEdge,
  type RouteEdgeKind,
  type RouteIssue,
  type RoutePlan,
} from '@zhijing/core'
import {
  Badge,
  Button,
  Checkbox,
  cx,
  Field,
  focusRing,
  Input,
  icon,
  RadioGroup,
  Select,
  Switch,
  useToast,
} from '@zhijing/ui'
import { Crosshair, Link2, Route as RouteIcon, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ObjButton } from '../../objects/components.tsx'
import { formatNumber } from '../format.ts'
import { RouteCheck, type RouteCheckView } from './route-check.tsx'
import type { NetworkState } from './use-network.ts'

const KIND_OPTIONS: { value: RouteEdgeKind; label: string }[] = [
  { value: 'walkway', label: '步道' },
  { value: 'road', label: '车行道' },
  { value: 'stairs', label: '台阶' },
  { value: 'ramp', label: '坡道' },
]

export type Locate = { nodeIds: string[]; edgeIds: string[]; at: Pt | null }

/** 路网检查的问题，用人话说 */
export function describeIssue(
  issue: RouteIssue,
  names: { poi: (id: string) => string; slot: (id: string) => string },
) {
  switch (issue.kind) {
    case 'isolated':
      return `有 ${issue.edgeIds.length} 段路没和主路网连上（孤岛），从那里出发走不出来`
    case 'unattached_poi':
      return `「${names.poi(issue.poiId)}」还没挂上路网，没法给它规划路线`
    case 'unattached_slot':
      return `设备位「${names.slot(issue.slotId)}」还没挂上路网，游客从这台机器出发找不到路`
    case 'unreachable_poi':
      return `「${names.poi(issue.poiId)}」挂在一段孤立的路上，从主路网走不到`
    case 'unreachable_slot':
      return `设备位「${names.slot(issue.slotId)}」挂在一段孤立的路上`
    case 'near_nodes':
      return `两个路口只差 ${issue.distancePx} 像素却没连上，多半是想连没连到`
    case 'dead_end':
      return '断头路：这里是路的尽头，如果本来就到此为止可以不管'
    case 'broken_edge':
      return '有一段路的端点丢了，重画这一段'
    case 'poi_anchor_drift':
      return `「${names.poi(issue.poiId)}」挪过位置，路网里的入口还差 ${issue.distancePx} 像素，点「按新位置重新挂接」`
    case 'slot_anchor_drift':
      return `设备位「${names.slot(issue.slotId)}」挪过位置，路网里的入口还差 ${issue.distancePx} 像素，点「按新位置重新挂接」`
  }
}

function issueLocate(issue: RouteIssue): Locate {
  switch (issue.kind) {
    case 'isolated':
      return { nodeIds: issue.nodeIds, edgeIds: issue.edgeIds, at: issue.at }
    case 'near_nodes':
      return { nodeIds: issue.nodeIds, edgeIds: [], at: issue.at }
    case 'dead_end':
      return { nodeIds: [issue.nodeId], edgeIds: [], at: issue.at }
    case 'broken_edge':
      return { nodeIds: [], edgeIds: [issue.edgeId], at: null }
    default:
      return { nodeIds: [], edgeIds: [], at: issue.at }
  }
}

const meters = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} 公里` : `${Math.round(m)} 米`)

function EdgeForm({
  net,
  ids,
  onClose,
  onSelect,
  onUndo,
}: {
  net: NetworkState
  ids: ReadonlySet<string>
  onClose: () => void
  onSelect: (ids: string[]) => void
  onUndo: () => void
}) {
  const toast = useToast()
  const edges = net.graph.edges.filter((e) => ids.has(e.id))
  const first = edges[0] as RouteEdge | undefined
  const nodes = useMemo(() => indexNodes(net.graph), [net.graph])
  if (!first) return null
  const same = <K extends keyof RouteEdge>(k: K) => edges.every((e) => e[k] === first[k])
  const totalM = edges.reduce<number | null>((s, e) => {
    const m = edgeLengthMeters(e, nodes, net.scale)
    return s === null || m === null ? null : s + m
  }, 0)
  const totalPx = edges.reduce((s, e) => s + edgeLengthPx(e, nodes), 0)
  const stairs = same('kind') && first.kind === 'stairs'
  const set = (patch: Partial<RouteEdge>) => net.setEdgeAttrs(ids, patch)
  return (
    <section className="flex flex-col gap-4" aria-label="路段属性">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-title text-text-primary">
          {edges.length === 1 ? '路段' : `已选 ${edges.length} 段`}
        </h3>
        <span className="font-mono text-small tabular-nums text-text-secondary">
          {totalM !== null ? meters(totalM) : `${Math.round(totalPx)} 像素`}
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-small text-text-secondary">类型</span>
        <RadioGroup
          aria-label="路段类型"
          value={same('kind') ? first.kind : ''}
          onValueChange={(v) => set({ kind: v as RouteEdgeKind })}
          options={KIND_OPTIONS}
        />
      </div>
      <Switch
        label="无障碍可通行"
        description={stairs ? '台阶一律不可通行，无障碍路线会绕开' : '轮椅、婴儿车能走'}
        checked={!stairs && same('accessible') && first.accessible}
        disabled={stairs}
        onCheckedChange={(v) => set({ accessible: v })}
      />
      <Switch
        label="单向"
        description="只能顺着画线的方向走"
        checked={same('oneway') && first.oneway}
        onCheckedChange={(v) => set({ oneway: v })}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field label="开放" optional hint="不填为全天">
          <Input
            type="time"
            value={(same('openHours') && first.openHours?.from) || ''}
            onChange={(e) =>
              set({
                openHours: e.target.value
                  ? { from: e.target.value, to: first.openHours?.to ?? '18:00' }
                  : null,
              })
            }
          />
        </Field>
        <Field label="关闭" optional>
          <Input
            type="time"
            value={(same('openHours') && first.openHours?.to) || ''}
            onChange={(e) =>
              set({
                openHours: e.target.value
                  ? { from: first.openHours?.from ?? '08:00', to: e.target.value }
                  : null,
              })
            }
          />
        </Field>
      </div>
      {edges.length === 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            leading={<RouteIcon {...icon} aria-hidden />}
            onClick={() => onSelect(chainOf(net.graph, first.id))}
          >
            选中整条路
          </Button>
          <Button variant="ghost" onClick={() => onSelect(componentEdgesOf(net.graph, first.id))}>
            选中相连的一片
          </Button>
        </div>
      )}
      <p className="text-small text-text-muted">
        单击选一小段（两个点之间），双击选整条路（到路口为止），按住 Shift 拖动可框选
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <ObjButton
          variant="danger"
          onPress={() => {
            const label = edges.length === 1 ? '删段' : '删整条'
            net.removeSelected(ids, new Set(), label)
            toast.toast({
              title: edges.length === 1 ? '已删除这一段' : `已删除 ${edges.length} 段路`,
              onUndo,
            })
            onClose()
          }}
        >
          <Trash2 {...icon} aria-hidden />
          {edges.length === 1 ? '删除这一段' : `删除这 ${edges.length} 段`}
        </ObjButton>
        <Button variant="ghost" onClick={onClose}>
          关闭
        </Button>
      </div>
    </section>
  )
}

/** 路网面板：保存状态、路段属性、路网检查、试走 */
export function NetworkPanel({
  net,
  pois,
  slots,
  selectedEdgeIds,
  selectedNodeIds,
  onSelectEdges,
  onSelectNodes,
  onLocate,
  onPlan,
  onSave,
  onUndo,
  checkView,
  onCheckView,
}: {
  net: NetworkState
  pois: readonly Poi[]
  slots: readonly DeviceSlot[]
  selectedEdgeIds: ReadonlySet<string>
  selectedNodeIds: ReadonlySet<string>
  onSelectEdges: (ids: string[]) => void
  onSelectNodes: (ids: string[]) => void
  onLocate: (l: Locate) => void
  onPlan: (plan: { lines: [number, number][][]; stops: Pt[] } | null) => void
  onSave: () => void
  onUndo: () => void
  checkView: RouteCheckView | null
  onCheckView: (v: RouteCheckView | null) => void
}) {
  const toast = useToast()
  const poiName = (id: string) => pois.find((p) => p.id === id)?.name.zh ?? '已删除的点位'
  const slotName = (id: string) => slots.find((s) => s.id === id)?.name ?? '已删除的设备位'
  const placed = slots.filter((s) => s.position)
  const attachedPois = pois.filter((p) => net.graph.nodes.some((n) => n.poiId === p.id))
  const sorted = [...net.issues].sort(
    (a, b) =>
      ['error', 'warning', 'hint'].indexOf(issueSeverity(a)) -
      ['error', 'warning', 'hint'].indexOf(issueSeverity(b)),
  )
  // 断头路往往是有意的（路到景点为止），合成一行，点一下依次定位
  const deadEnds = sorted.filter((i) => i.kind === 'dead_end')
  const listed = sorted.filter((i) => i.kind !== 'dead_end')
  const [deadIndex, setDeadIndex] = useState(0)
  const serious = net.issues.filter((i) => issueSeverity(i) !== 'hint').length
  const unattached = net.issues.some(
    (i) => i.kind === 'unattached_poi' || i.kind === 'unattached_slot',
  )

  const [from, setFrom] = useState<string>('')
  const [stops, setStops] = useState<string[]>([])
  const [accessible, setAccessible] = useState(false)
  const [optimize, setOptimize] = useState(true)
  const [plan, setPlan] = useState<RoutePlan | null>(null)
  const start = from || placed.find((s) => net.graph.nodes.some((n) => n.slotId === s.id))?.id || ''

  const run = (next: { stops?: string[]; accessible?: boolean; optimize?: boolean } = {}) => {
    const st = next.stops ?? stops
    const acc = next.accessible ?? accessible
    const opt = next.optimize ?? optimize
    if (!start || !st.length) {
      setPlan(null)
      onPlan(null)
      return
    }
    const result = net.plan(
      { slotId: start },
      st.map((poiId) => ({ poiId })),
      { accessible: acc, optimizeOrder: opt },
    )
    setPlan(result)
    if (result.reachable) {
      const ordered = result.order.map((i) => st[i] as string)
      onPlan({
        lines: result.legs.map((l) => l.points),
        stops: ordered.map((id) => pois.find((p) => p.id === id)?.pixel ?? { x: 0, y: 0 }),
      })
    } else onPlan(null)
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" aria-label="路网">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-small text-text-secondary">
            <span className="font-mono tabular-nums text-text-primary">
              {formatNumber(net.graph.edges.length)}
            </span>{' '}
            段路 ·{' '}
            <span className="font-mono tabular-nums text-text-primary">
              {formatNumber(net.graph.nodes.length)}
            </span>{' '}
            个节点
          </p>
          {net.dirty ? (
            <Badge tone="warning">未保存</Badge>
          ) : net.network?.version ? (
            <Badge>已保存</Badge>
          ) : null}
        </div>
        {net.scaleKind === 'none' && (
          <p className="text-small text-text-muted">
            空间还没配准，距离只按图上像素算，不出步行时间
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={!net.dirty || net.saving} onClick={onSave}>
            {net.saving ? '保存中…' : '保存路网'}
          </Button>
          {net.dirty && (
            <Button variant="ghost" onClick={net.discard}>
              放弃修改
            </Button>
          )}
        </div>
      </section>

      {net.dirty && (
        <p className="text-small text-text-muted">
          保存时会自动整理：交叉处连成路口、端点落在路上自动接上、重复的点合并
        </p>
      )}

      {selectedEdgeIds.size > 0 && (
        <EdgeForm
          net={net}
          ids={selectedEdgeIds}
          onClose={() => onSelectEdges([])}
          onSelect={onSelectEdges}
          onUndo={onUndo}
        />
      )}

      {selectedEdgeIds.size === 0 && selectedNodeIds.size > 0 && (
        <section className="flex flex-col gap-3" aria-label="已选的点">
          <h3 className="text-title text-text-primary">
            {selectedNodeIds.size === 1 ? '已选 1 个点' : `已选 ${selectedNodeIds.size} 个点`}
          </h3>
          <p className="text-small text-text-muted">
            删掉路中间的点，两边的路会自动接起来；删路口会连同它的路一起删
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <ObjButton
              variant="danger"
              onPress={() => {
                net.removeSelected(new Set(), selectedNodeIds)
                toast.toast({ title: '已删除', onUndo })
                onSelectNodes([])
              }}
            >
              <Trash2 {...icon} aria-hidden />
              删除
            </ObjButton>
            <Button variant="ghost" onClick={() => onSelectNodes([])}>
              取消选择
            </Button>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3" aria-label="路网检查">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-title text-text-primary">路网检查</h3>
          <span className="text-small text-text-muted">
            {net.issues.length === 0
              ? '没有发现问题'
              : `${serious} 个要处理 · ${net.issues.length - serious} 个提醒`}
          </span>
        </div>
        {unattached && (
          <Button
            variant="secondary"
            leading={<Link2 {...icon} aria-hidden />}
            onClick={() => {
              const r = net.attachAll()
              toast.toast({
                title: r.attached.length
                  ? `已把 ${r.attached.length} 个挂到最近的路上${r.skipped.length ? `，${r.skipped.length} 个离路太远没挂` : ''}`
                  : '附近没有路可以挂，先把路画过去',
                ...(r.attached.length
                  ? { tone: 'success' as const, onUndo: () => void net.undo() }
                  : {}),
              })
            }}
          >
            挂到最近的路
          </Button>
        )}
        {sorted.length > 0 && (
          <ul className="flex flex-col" aria-label="检查结果">
            {deadEnds.length > 0 && (
              <li>
                <button
                  type="button"
                  className={cx(
                    focusRing,
                    'flex w-full items-start gap-3 rounded-control px-2 py-2 text-left transition-colors hover:bg-surface-hover',
                  )}
                  onClick={() => {
                    const issue = deadEnds[deadIndex % deadEnds.length] as RouteIssue
                    onLocate(issueLocate(issue))
                    setDeadIndex((n) => n + 1)
                  }}
                >
                  <span aria-hidden className="mt-2 size-2 shrink-0 rounded-round bg-line-strong" />
                  <span className="min-w-0 flex-1 text-body text-text-primary">
                    {deadEnds.length}{' '}
                    处断头路（路到这里为止）。本来就是尽头的可以不管，点一下依次查看
                  </span>
                  <Crosshair
                    {...icon}
                    aria-label="定位"
                    className="mt-1 shrink-0 text-text-muted"
                  />
                </button>
              </li>
            )}
            {listed.slice(0, 30).map((issue, i) => {
              const sev = issueSeverity(issue)
              const loc = issueLocate(issue)
              return (
                <li key={`${issue.kind}-${i}`}>
                  <button
                    type="button"
                    className={cx(
                      focusRing,
                      'flex w-full items-start gap-3 rounded-control px-2 py-2 text-left transition-colors hover:bg-surface-hover',
                    )}
                    onClick={() => {
                      onLocate(loc)
                      if (loc.edgeIds.length) onSelectEdges(loc.edgeIds)
                    }}
                  >
                    <span
                      aria-hidden
                      className={cx(
                        'mt-2 size-2 shrink-0 rounded-round',
                        sev === 'error'
                          ? 'bg-status-danger'
                          : sev === 'warning'
                            ? 'bg-status-warning'
                            : 'bg-line-strong',
                      )}
                    />
                    <span className="min-w-0 flex-1 text-body text-text-primary">
                      {describeIssue(issue, { poi: poiName, slot: slotName })}
                    </span>
                    <Crosshair
                      {...icon}
                      aria-label="定位"
                      className="mt-1 shrink-0 text-text-muted"
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <RouteCheck net={net} pois={pois} slots={slots} view={checkView} onView={onCheckView} />

      <section className="flex flex-col gap-3" aria-label="试走">
        <h3 className="text-title text-text-primary">试走</h3>
        {placed.length === 0 ? (
          <p className="text-small text-text-muted">先在地图上放一个设备位，从它出发试走</p>
        ) : (
          <>
            <Field label="从哪台设备出发">
              <Select
                aria-label="出发设备位"
                value={start}
                onValueChange={(v) => {
                  setFrom(v)
                  setPlan(null)
                  onPlan(null)
                }}
                options={placed.map((s) => ({ value: s.id, label: s.name }))}
              />
            </Field>
            <div className="flex flex-col gap-2">
              <span className="text-small text-text-secondary">去哪里（可多选，顺游）</span>
              {attachedPois.length === 0 ? (
                <p className="text-small text-text-muted">还没有挂上路网的点位</p>
              ) : (
                <fieldset className="flex flex-col gap-2" aria-label="目的地">
                  {attachedPois.map((p) => (
                    <Checkbox
                      key={p.id}
                      label={p.name.zh}
                      checked={stops.includes(p.id)}
                      onCheckedChange={(v) => {
                        const next = v
                          ? [...stops, p.id].slice(0, 8)
                          : stops.filter((x) => x !== p.id)
                        setStops(next)
                        run({ stops: next })
                      }}
                    />
                  ))}
                </fieldset>
              )}
            </div>
            <Switch
              label="无障碍路线"
              description="不走台阶，按 0.8 米 / 秒估算"
              checked={accessible}
              onCheckedChange={(v) => {
                setAccessible(v)
                run({ accessible: v })
              }}
            />
            {stops.length > 1 && (
              <Switch
                label="自动排顺序"
                description="按路网求最短的游览顺序"
                checked={optimize}
                onCheckedChange={(v) => {
                  setOptimize(v)
                  run({ optimize: v })
                }}
              />
            )}
            {plan && (
              <div
                role="status"
                aria-label="试走结果"
                className="flex flex-col gap-2 rounded-card border border-line-hairline p-4"
              >
                {plan.reachable ? (
                  <>
                    <div className="flex items-baseline gap-2">
                      {plan.seconds !== null ? (
                        <>
                          <span className="font-mono text-headline tabular-nums text-accent-primary">
                            {formatWalkMinutes(plan.seconds)}
                          </span>
                          <span className="text-small text-text-secondary">分钟</span>
                          <span className="ml-auto font-mono text-small tabular-nums text-text-secondary">
                            {meters(plan.meters as number)}
                          </span>
                        </>
                      ) : (
                        <span className="font-mono text-small tabular-nums text-text-secondary">
                          图上 {Math.round(plan.lengthPx)} 像素
                        </span>
                      )}
                    </div>
                    <p className="text-small text-text-muted">
                      {plan.accessible
                        ? '无障碍路线，不走台阶'
                        : plan.hasStairs
                          ? '途经台阶'
                          : '全程无台阶'}
                    </p>
                    {plan.legs.length > 1 && (
                      <ol className="flex flex-col gap-1 text-small">
                        {plan.legs.map((l, i) => (
                          <li key={i} className="flex items-baseline gap-2">
                            <span className="font-mono tabular-nums text-text-muted">{i + 1}</span>
                            <span className="min-w-0 flex-1 truncate text-text-primary">
                              {'poiId' in l.to ? poiName(l.to.poiId) : ''}
                            </span>
                            {l.meters !== null && (
                              <span className="font-mono tabular-nums text-text-secondary">
                                {meters(l.meters)}
                              </span>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                  </>
                ) : (
                  <p className="text-body text-text-primary">
                    {plan.reason === 'start_not_on_network'
                      ? '这台设备还没挂上路网，先点「挂到最近的路」'
                      : plan.reason === 'stop_not_on_network'
                        ? '有目的地还没挂上路网'
                        : plan.accessible
                          ? '没有不走台阶的路能到，检查台阶旁有没有坡道'
                          : '路不通：起点和目的地不在同一片路网上'}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
