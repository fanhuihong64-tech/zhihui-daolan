import type { DeviceSlot, Poi } from '@zhijing/contract'
import type { PrecomputedRoute, Pt } from '@zhijing/core'
import { Badge, Button, cx, Field, focusRing, icon, Select } from '@zhijing/ui'
import { Route as RouteIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { NetworkState } from './use-network.ts'

/** 地图上显示的路线检查：一台设备到全部点位的路线，active 那条加粗，到不了的点位标红 */
export interface RouteCheckView {
  slotId: string
  lines: { poiId: string; coords: [number, number][] }[]
  unreachable: { poiId: string; at: Pt }[]
  active: string | null
}

const meters = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} 公里` : `${Math.round(m)} 米`)

const REASON: Record<NonNullable<PrecomputedRoute['reason']>, string> = {
  origin_off_network: '这台设备离路太远，先把路画到它旁边',
  target_off_network: '离路太远，把路画到它旁边',
  no_path: '路不通：和设备不在同一片路网上',
}

/**
 * 路线检查：选一台设备，一键看它到每个点位怎么走（与发布到终端的是同一个算法、同一份结果），
 * 列表按远近排，点一条在地图上画出来；到不了的点位标红并说原因。
 */
export function RouteCheck({
  net,
  pois,
  slots,
  view,
  onView,
}: {
  net: NetworkState
  pois: readonly Poi[]
  slots: readonly DeviceSlot[]
  view: RouteCheckView | null
  onView: (v: RouteCheckView | null) => void
}) {
  const placed = slots.filter((s) => s.position)
  const [slotId, setSlotId] = useState('')
  const current = slotId || view?.slotId || placed[0]?.id || ''
  const poiOf = useMemo(() => new Map(pois.map((p) => [p.id, p] as const)), [pois])
  // 打开着就跟着路网实时重算（改了路马上能看到效果）
  const result = useMemo(
    () => (view ? net.slotRoutes(view.slotId) : null),
    // biome-ignore lint/correctness/useExhaustiveDependencies: 路网或设备变了才重算
    [view?.slotId, net.graph, pois, slots],
  )
  const sorted = useMemo(() => {
    if (!result) return []
    return [...result.routes].sort((a, b) => {
      if (a.reachable !== b.reachable) return a.reachable ? -1 : 1
      return a.lengthPx - b.lengthPx
    })
  }, [result])

  const show = (id: string, active: string | null = null) => {
    const r = net.slotRoutes(id)
    if (!r) return
    onView({
      slotId: id,
      active,
      lines: r.routes
        .filter((x) => x.reachable)
        .map((x) => ({
          poiId: x.poiId,
          coords: Array.from(
            { length: x.path.length / 2 },
            (_, i) => [x.path[2 * i], x.path[2 * i + 1]] as [number, number],
          ),
        })),
      unreachable: r.routes
        .filter((x) => !x.reachable)
        .flatMap((x) => {
          const p = poiOf.get(x.poiId)
          return p ? [{ poiId: x.poiId, at: p.pixel }] : []
        }),
    })
  }

  // 改了路：地图上的线跟着重画
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只跟着路网变
  useEffect(() => {
    if (view) show(view.slotId, view.active)
  }, [net.graph])

  if (!placed.length)
    return (
      <section className="flex flex-col gap-2" aria-label="路线检查">
        <h3 className="text-title text-text-primary">路线检查</h3>
        <p className="text-small text-text-muted">先在地图上放一台设备，就能看它到每个点位怎么走</p>
      </section>
    )

  const ok = sorted.filter((r) => r.reachable).length
  const bad = sorted.length - ok
  return (
    <section className="flex flex-col gap-3" aria-label="路线检查">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-title text-text-primary">路线检查</h3>
        {view && (
          <span className="text-small text-text-muted">
            能到 <span className="font-mono tabular-nums text-text-primary">{ok}</span>
            {bad > 0 && (
              <>
                {' · '}到不了{' '}
                <span className="font-mono tabular-nums text-status-danger">{bad}</span>
              </>
            )}
          </span>
        )}
      </div>
      <p className="text-small text-text-muted">
        看某台设备到每个点位的路线。终端上「到这去」画的就是这些线。
      </p>
      <Field label="从哪台设备看">
        <Select
          aria-label="路线检查的设备"
          value={current}
          onValueChange={(v) => {
            setSlotId(v)
            if (view) show(v)
          }}
          options={placed.map((s) => ({ value: s.id, label: s.name }))}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={view ? 'secondary' : 'primary'}
          leading={<RouteIcon {...icon} aria-hidden />}
          onClick={() => show(current)}
          disabled={!current}
        >
          {view ? '重新计算' : '查看到全部点位的路线'}
        </Button>
        {view && (
          <Button variant="ghost" onClick={() => onView(null)}>
            收起
          </Button>
        )}
      </div>
      {result && !result.originOnNetwork && (
        <p role="alert" className="text-small text-status-danger">
          {REASON.origin_off_network}
        </p>
      )}
      {view && sorted.length === 0 && (
        <p className="text-small text-text-muted">这个空间还没有启用的点位</p>
      )}
      {view && sorted.length > 0 && (
        <ul className="flex flex-col" aria-label="路线列表">
          {sorted.map((r) => {
            const name = poiOf.get(r.poiId)?.name.zh ?? '已删除的点位'
            const active = view.active === r.poiId
            return (
              <li key={r.poiId}>
                <button
                  type="button"
                  aria-pressed={active}
                  className={cx(
                    focusRing,
                    'flex w-full items-baseline gap-3 rounded-control px-2 py-2 text-left transition-colors hover:bg-surface-hover',
                    active && 'bg-surface-selected',
                  )}
                  onClick={() => onView({ ...view, active: active ? null : r.poiId })}
                >
                  <span
                    aria-hidden
                    className={cx(
                      'size-2 shrink-0 rounded-round',
                      r.reachable ? 'bg-accent-secondary' : 'bg-status-danger',
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate text-body text-text-primary">
                    {name}
                  </span>
                  {r.reachable ? (
                    <span className="shrink-0 font-mono text-small tabular-nums text-text-secondary">
                      {r.minutes !== null && r.meters !== null
                        ? `${r.minutes} 分钟 · ${meters(r.meters)}`
                        : `图上 ${Math.round(r.lengthPx)} 像素`}
                    </span>
                  ) : (
                    <Badge tone="danger">到不了</Badge>
                  )}
                </button>
                {!r.reachable && r.reason && (
                  <p className="pb-2 pl-8 text-small text-text-muted">{REASON[r.reason]}</p>
                )}
                {active && r.reachable && r.hasStairs && (
                  <p className="pb-2 pl-8 text-small text-text-muted">途经台阶</p>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
