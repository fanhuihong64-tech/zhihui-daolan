import type { Poi, PoiType, Space } from '@zhijing/contract'
import {
  Button,
  cx,
  EmptyState,
  focusRing,
  Input,
  icon,
  Notice,
  Sheet,
  Skeleton,
  Switch,
  Tooltip,
  useBreakpoint,
} from '@zhijing/ui'
import { ChevronLeft, MapPinned, Plus, Search } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { assetUrl } from '../api/client.ts'
import { useDevices, usePois, usePoiTypes, useRoutes, useSpaces } from '../api/queries.ts'
import { useCurrentProject } from '../shell/project.ts'
import { useRegisterSelection } from '../shell/selection.ts'
import { formatLngLat, formatNumber } from './format.ts'
import { SpaceMap } from './space-map.tsx'
import { LoadError, RowsSkeleton } from './states.tsx'

/** 打开页面时可用 ?poi=<ID> 直接选中一个点位（分享链接、截图） */
function initialPoiId(): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get('poi')
}

function Prop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd className="col-span-2 min-w-0 text-small text-text-primary">{children}</dd>
    </div>
  )
}

function floorLabel(floor: number) {
  if (floor === 0) return '地面层'
  return floor > 0 ? `${floor} 层` : `地下 ${-floor} 层`
}

function PoiDetail({ poi, type }: { poi: Poi; type: PoiType | undefined }) {
  return (
    <div className="flex flex-col gap-6">
      <dl className="flex flex-col [&>*+*]:border-t [&>*+*]:border-line-hairline">
        <Prop label="类型">{type ? type.name.zh : '未分类'}</Prop>
        <Prop label="底图位置">
          <span className="font-mono tabular-nums">
            {Math.round(poi.pixel.x)}, {Math.round(poi.pixel.y)}
          </span>
        </Prop>
        <Prop label="经纬度">
          {poi.geo ? (
            <span className="flex flex-col gap-1">
              <span className="font-mono tabular-nums">{formatLngLat(poi.geo)}</span>
              <span className="text-caption text-text-muted">
                WGS-84 · {poi.geoSource === 'surveyed' ? '实测' : '按底图配准推算，待现场核对'}
              </span>
            </span>
          ) : (
            <span className="text-text-muted">未配准</span>
          )}
        </Prop>
        <Prop label="楼层">{floorLabel(poi.floor)}</Prop>
      </dl>
      {poi.intro ? (
        <section aria-label="介绍" className="flex flex-col gap-2">
          <h3 className="text-small text-text-muted">介绍</h3>
          <p className="text-body text-text-primary">{poi.intro.zh}</p>
          {poi.intro.en && <p className="text-small text-text-secondary">{poi.intro.en}</p>}
        </section>
      ) : (
        <p className="text-small text-text-muted">
          还没有介绍。内容模块上线后可在这里补写中英文介绍。
        </p>
      )}
    </div>
  )
}

function PoiList({
  pois,
  types,
  selectedId,
  onPick,
}: {
  pois: readonly Poi[]
  types: Map<string, PoiType>
  selectedId: string | null
  onPick: (poi: Poi) => void
}) {
  if (!pois.length) {
    return <p className="px-2 py-4 text-small text-text-muted">没有符合条件的点位</p>
  }
  return (
    <ul className="flex flex-col">
      {pois.map((p) => {
        const selected = p.id === selectedId
        return (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onPick(p)}
              aria-current={selected ? 'true' : undefined}
              className={cx(
                focusRing,
                'flex w-full items-center gap-3 rounded-control px-2 py-2 text-left transition-colors hover:bg-surface-hover',
              )}
            >
              <span
                aria-hidden
                className={cx(
                  'size-2 shrink-0 rounded-round',
                  selected
                    ? 'bg-(--zj-map-marker-selected-fill)'
                    : 'bg-(--zj-map-marker-default-fill)',
                )}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className={cx(
                    'truncate text-body',
                    selected ? 'text-accent-secondary' : 'text-text-primary',
                  )}
                >
                  {p.name.zh}
                </span>
                {p.name.en && (
                  <span className="truncate text-caption text-text-muted">{p.name.en}</span>
                )}
              </span>
              <span className="shrink-0 text-caption text-text-muted">
                {(p.typeId && types.get(p.typeId)?.name.zh) || ''}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function Filters({
  types,
  hidden,
  onToggle,
  query,
  onQuery,
  showRoutes,
  onShowRoutes,
  routeCount,
  part = 'all',
}: {
  /** PC 上搜索留在右侧列表上方，类型与道路开关放到底图下方 */
  part?: 'all' | 'search' | 'layers'
  types: readonly PoiType[]
  hidden: ReadonlySet<string>
  onToggle: (id: string) => void
  query: string
  onQuery: (q: string) => void
  showRoutes: boolean
  onShowRoutes: (v: boolean) => void
  routeCount: number
}) {
  return (
    <div className="flex flex-col gap-4">
      {part !== 'layers' && (
        <Input
          aria-label="搜索点位"
          placeholder="点位名称"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          leading={<Search {...icon} aria-hidden />}
        />
      )}
      {part !== 'search' && (
        <>
          <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
            <legend className="sr-only">按类型筛选</legend>
            {types.map((t) => {
              const on = !hidden.has(t.id)
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onToggle(t.id)}
                  className={cx(
                    focusRing,
                    'inline-flex h-(--zj-control-sm) items-center gap-2 rounded-tag border px-2 text-small transition-colors',
                    on
                      ? 'border-line-strong bg-surface-card text-text-primary'
                      : 'border-line-hairline text-text-muted hover:text-text-primary',
                  )}
                >
                  {t.name.zh}
                  <span className="font-mono tabular-nums text-text-muted">{t.poiCount}</span>
                </button>
              )
            })}
          </fieldset>
          <Switch
            label={`显示道路（${routeCount} 条）`}
            checked={showRoutes}
            onCheckedChange={onShowRoutes}
          />
        </>
      )}
    </div>
  )
}

function Panel({
  space,
  selected,
  types,
  onBack,
  children,
}: {
  space: Space
  selected: Poi | null
  types: Map<string, PoiType>
  onBack: () => void
  children: ReactNode
}) {
  if (selected) {
    return (
      <>
        <header className="flex flex-col gap-3 px-6 pt-4 pb-4">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3 self-start"
            leading={<ChevronLeft {...icon} aria-hidden />}
            onClick={onBack}
          >
            全部点位
          </Button>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-title text-text-primary">{selected.name.zh}</h2>
            {selected.name.en && <p className="text-small text-text-muted">{selected.name.en}</p>}
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-6">
          <PoiDetail
            poi={selected}
            type={selected.typeId ? types.get(selected.typeId) : undefined}
          />
        </div>
      </>
    )
  }
  return (
    <>
      <header className="flex flex-col gap-1 px-6 pt-6 pb-4">
        <h2 className="text-title text-text-primary">{space.name.zh}</h2>
        <p className="text-small text-text-muted">
          点位 <span className="font-mono tabular-nums">{space.poiCount}</span> · 道路{' '}
          <span className="font-mono tabular-nums">{space.routeCount}</span>
          {space.basemap && (
            <>
              {' '}
              · 底图{' '}
              <span className="font-mono tabular-nums">
                {space.basemap.width}×{space.basemap.height}
              </span>
            </>
          )}
        </p>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-6 pb-6">{children}</div>
    </>
  )
}

/** 空间里还没有点位：只给下一步，不放示例数据。点位编辑随空间编辑器上线，按钮先禁用并说明 */
function NoPois({ className }: { className?: string }) {
  const reason = '空间编辑器上线后可用'
  return (
    <EmptyState
      className={className}
      icon={<MapPinned {...icon} aria-hidden />}
      title="这张底图上还没有点位"
      description="点位在知径里逐个添加：在底图上落点，再填名称、类型和介绍。"
      action={
        <Tooltip content={reason}>
          <span className="flex">
            <Button variant="secondary" disabled leading={<Plus {...icon} aria-hidden />}>
              在底图上添加第一个点位
            </Button>
          </span>
        </Tooltip>
      }
    />
  )
}

/** PC 上没有点位时：底图占满整宽，下方一行说明加下一步，不另开空面板 */
function NoPoisInline() {
  const reason = '空间编辑器上线后可用'
  return (
    <div className="flex items-center justify-between gap-6">
      <p className="text-small text-text-secondary">
        这张底图上还没有点位。拖动平移、滚轮缩放看底图；点位在知径里逐个落点，再填名称、类型和介绍。
      </p>
      <Tooltip content={reason}>
        <span className="flex shrink-0">
          <Button variant="secondary" disabled leading={<Plus {...icon} aria-hidden />}>
            在底图上添加第一个点位
          </Button>
        </span>
      </Tooltip>
    </div>
  )
}

function SpacePage() {
  const bp = useBreakpoint()
  const desktop = bp === 'desktop'
  const current = useCurrentProject()
  const projectId = current.project?.id
  const spaces = useSpaces(projectId)
  const space = spaces.data?.[0]
  const pois = usePois(projectId)
  const poiTypes = usePoiTypes(projectId)
  const routes = useRoutes(space?.id)
  const devices = useDevices(projectId)

  const [selectedId, setSelectedId] = useState<string | null>(initialPoiId)
  const [focus, setFocus] = useState<{ id: string; nonce: number } | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [showRoutes, setShowRoutes] = useState(true)

  const types = useMemo(
    () => new Map((poiTypes.data ?? []).map((t) => [t.id, t] as const)),
    [poiTypes.data],
  )
  const spacePois = useMemo(
    () => (pois.data ?? []).filter((p) => p.spaceId === space?.id),
    [pois.data, space?.id],
  )
  const visiblePois = useMemo(() => {
    const q = query.trim().toLowerCase()
    return spacePois.filter(
      (p) =>
        !(p.typeId && hidden.has(p.typeId)) &&
        (!q || p.name.zh.includes(q) || (p.name.en ?? '').toLowerCase().includes(q)),
    )
  }, [spacePois, hidden, query])
  const selected = spacePois.find((p) => p.id === selectedId) ?? null
  // ⌘K「新建点位」带来 ?create=1：说明编辑器还没上线，不假装能建
  const wantsCreate = new URLSearchParams(window.location.search).get('create') === '1'
  useRegisterSelection(
    selected ? { type: 'poi', id: selected.id, name: selected.name.zh } : undefined,
  )

  const pick = (poi: Poi) => {
    setSelectedId(poi.id)
    setFocus({ id: poi.id, nonce: Date.now() })
  }
  const toggleType = (id: string) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const error = current.error ?? spaces.error ?? pois.error ?? poiTypes.error ?? routes.error
  const loading = current.isPending || spaces.isPending || pois.isPending || poiTypes.isPending

  const filterProps = {
    types: poiTypes.data ?? [],
    hidden,
    onToggle: toggleType,
    query,
    onQuery: setQuery,
    showRoutes,
    onShowRoutes: setShowRoutes,
    routeCount: routes.data?.length ?? space?.routeCount ?? 0,
  }
  const filters = (
    <Filters
      types={poiTypes.data ?? []}
      hidden={hidden}
      onToggle={toggleType}
      query={query}
      onQuery={setQuery}
      showRoutes={showRoutes}
      onShowRoutes={setShowRoutes}
      routeCount={routes.data?.length ?? space?.routeCount ?? 0}
    />
  )
  const list = <PoiList pois={visiblePois} types={types} selectedId={selectedId} onPick={pick} />

  const empty = spacePois.length === 0 && (routes.data?.length ?? 0) === 0
  let body: ReactNode
  if (error) {
    body = (
      <LoadError
        error={error}
        onRetry={() => {
          current.refetch()
          void spaces.refetch()
          void pois.refetch()
          void poiTypes.refetch()
          void routes.refetch()
        }}
      />
    )
  } else if (loading) {
    body = (
      <div aria-busy className="flex min-h-0 flex-1 gap-6">
        <Skeleton shape="block" className="min-h-(--zj-layout-sheet) flex-1" />
        {desktop && (
          <div className="w-(--zj-layout-sheet) shrink-0 rounded-card border border-line-hairline bg-surface-card">
            <RowsSkeleton rows={6} />
          </div>
        )}
      </div>
    )
  } else if (!current.project) {
    body = (
      <EmptyState
        icon={<MapPinned {...icon} aria-hidden />}
        title="还没有项目"
        description="用数据集导入工具把现场项目导进来：在 web/ 下运行 pnpm dataset:import <数据集目录>。"
      />
    )
  } else if (!space?.basemap) {
    body = (
      <EmptyState
        icon={<MapPinned {...icon} aria-hidden />}
        title="这个项目还没有空间底图"
        description="底图与点位随数据集一起导入；导入后刷新本页即可看到。"
      />
    )
  } else {
    const map = (
      <SpaceMap
        basemapUrl={assetUrl(space.basemap.assetId)}
        compassUrl={space.compass ? assetUrl(space.compass.assetId) : undefined}
        width={space.basemap.width}
        height={space.basemap.height}
        pois={visiblePois}
        routes={routes.data ?? []}
        devices={(devices.data ?? []).filter((d) => d.spaceId === space.id)}
        showRoutes={showRoutes}
        selectedId={selectedId}
        onSelect={setSelectedId}
        focus={focus}
        fitToBasemap
        className="w-full shrink-0 rounded-card border border-line-hairline"
      />
    )
    body =
      desktop && empty ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          {map}
          <NoPoisInline />
        </div>
      ) : desktop ? (
        <div className="flex min-h-0 flex-1 items-start gap-6">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            {map}
            <div className="flex flex-col gap-3">
              {!empty && <Filters {...filterProps} part="layers" />}
              <p className="text-caption text-text-muted">
                {empty
                  ? '拖动平移，滚轮或双指缩放。'
                  : '拖动平移，滚轮缩放。点位密集处先缩成小点，放大后逐个展开。'}
              </p>
            </div>
          </div>
          <aside
            aria-label={selected ? '点位详情' : '点位列表'}
            className="flex w-(--zj-layout-sheet) shrink-0 flex-col self-stretch rounded-card border border-line-hairline bg-surface-card"
          >
            <Panel
              space={space}
              selected={selected}
              types={types}
              onBack={() => setSelectedId(null)}
            >
              {empty ? (
                <NoPois />
              ) : (
                <>
                  <Filters {...filterProps} part="search" />
                  <div className="-mx-2">{list}</div>
                </>
              )}
            </Panel>
          </aside>
        </div>
      ) : (
        <>
          {map}
          {empty ? (
            <NoPois />
          ) : (
            <section aria-label="点位列表" className="flex flex-col gap-4">
              {filters}
              <div className="-mx-2">{list}</div>
            </section>
          )}
          <Sheet
            open={selected !== null}
            onOpenChange={(open) => !open && setSelectedId(null)}
            title={selected?.name.zh ?? ''}
            description={selected?.name.en}
          >
            {selected && (
              <PoiDetail
                poi={selected}
                type={selected.typeId ? types.get(selected.typeId) : undefined}
              />
            )}
          </Sheet>
        </>
      )
  }

  return (
    <main
      className={cx(
        'mx-auto flex max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8',
        desktop && 'h-full',
      )}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-headline text-text-primary">空间与点位</h1>
        <p className="truncate text-small text-text-muted">
          {current.project?.name ?? '—'}
          {space && (
            <>
              {' '}
              · 点位 <span className="font-mono tabular-nums">{formatNumber(space.poiCount)}</span>{' '}
              · 道路{' '}
              <span className="font-mono tabular-nums">{formatNumber(space.routeCount)}</span> ·
              设备 <span className="font-mono tabular-nums">{devices.data?.length ?? 0}</span>
            </>
          )}
        </p>
      </div>
      {wantsCreate && (
        <Notice tone="info">
          新建点位随空间编辑器（M2）上线；现在可以先在底图上确认位置，编辑器上线后点一下底图就能放下点位
        </Notice>
      )}
      {body}
    </main>
  )
}

export { SpacePage }
