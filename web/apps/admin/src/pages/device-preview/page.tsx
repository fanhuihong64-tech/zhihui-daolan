/**
 * 终端预览（/devices/preview?slot=）：在浏览器里按某个设备位的屏幕规格渲染这台终端的界面，所有功能都能点。
 * 读的是与安卓终端同一份内容包（已发布 / 草稿），草稿模式下每秒查一次内容摘要，别的页面改了点位或定制，
 * 2 秒内原地刷新（不重载页面、不丢当前操作）。右侧调试面板显示版本、设备层参数、最近一次点击与路线计算耗时。
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import type { DevicePreview } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, buttonClass, cx, EmptyState, icon, Select, Skeleton } from '@zhijing/ui'
import { ArrowLeft, Bug, MonitorSmartphone, Moon, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { useCurrentProject } from '../../shell/project.ts'
import { Segmented } from '../customize/segmented.tsx'
import { Page, RequirePermission } from '../page.tsx'
import { fitScreen, fontCoefficient, GuideModel, idlePhase, type NavResult } from './model.ts'
import { recenterSecondsOf } from './recenter.ts'
import { isClean, useGuideSession } from './session.ts'
import { languageName } from './strings.ts'
import { TerminalScreen } from './terminal.tsx'

type Source = 'published' | 'draft'
type Orient = 'portrait' | 'landscape'
type ThemeChoice = 'auto' | 'light' | 'dark'
type FontChoice = 'auto' | 'standard' | 'large' | 'xlarge'

interface Search {
  p?: string
  slot?: string
  source?: Source
  orient?: Orient
  debug?: string
}

/** 草稿模式查摘要的间隔：改动后 2 秒内刷新 */
const DRAFT_POLL_MS = 1000
const PUBLISHED_POLL_MS = 10_000

export const previewKeys = {
  all: ['devicePreview'] as const,
  get: (slot: string, source: Source) => ['devicePreview', 'get', slot, source] as const,
  revision: (slot: string, source: Source) => ['devicePreview', 'revision', slot, source] as const,
}

export function DevicePreviewPage() {
  return (
    <RequirePermission permission="device.slot.read">
      <PreviewBody />
    </RequirePermission>
  )
}

interface Hit {
  what: string
  at: number
  x: number | null
  y: number | null
}

function PreviewBody() {
  const search = useSearch({ strict: false }) as Search
  const navigate = useNavigate()
  const client = useQueryClient()
  const { project } = useCurrentProject()
  const source: Source = search.source === 'draft' ? 'draft' : 'published'
  const setSearch = (patch: Partial<Search>) =>
    void navigate({
      to: '/devices/preview',
      search: ((prev: Search) => ({ ...prev, ...patch })) as never,
      replace: true,
    })

  const slots = useQuery({
    queryKey: ['deviceSlot', 'list', project?.id, 'preview'],
    enabled: !!project,
    queryFn: () => api.deviceSlot.list({ projectId: project?.id as string, limit: 100 }),
  })
  const slotItems = slots.data?.items.filter((s) => s.status !== 'retired') ?? []
  const slotId = search.slot ?? slotItems[0]?.id

  const preview = useQuery({
    queryKey: previewKeys.get(slotId ?? '', source),
    enabled: !!slotId,
    queryFn: () => api.devicePreview.get({ id: slotId as string, source }),
    staleTime: Number.POSITIVE_INFINITY,
    placeholderData: (prev) =>
      prev && prev.slot.id === slotId && prev.source === source ? prev : undefined,
  })

  // 内容摘要轮询：变了就原地重读（草稿每秒，已发布 10 秒）
  const revision = useQuery({
    queryKey: previewKeys.revision(slotId ?? '', source),
    enabled: !!slotId && !!preview.data,
    queryFn: () => api.devicePreview.revision({ id: slotId as string, source }),
    refetchInterval: source === 'draft' ? DRAFT_POLL_MS : PUBLISHED_POLL_MS,
    refetchIntervalInBackground: false,
  })
  const [lastRefresh, setLastRefresh] = useState<number | null>(null)
  useEffect(() => {
    const r = revision.data?.revision
    if (!r || !preview.data || preview.isFetching) return
    if (r !== preview.data.revision) {
      void client.invalidateQueries({ queryKey: previewKeys.get(slotId ?? '', source) })
      setLastRefresh(Date.now())
    }
  }, [revision.data, preview.data, preview.isFetching, client, slotId, source])

  const slotOptions = slotItems.map((s) => ({ value: s.id, label: s.name }))
  const toolbarSlot = (
    <Select
      aria-label="预览哪台设备"
      size="sm"
      options={slotOptions}
      value={slotId}
      onValueChange={(v) => setSearch({ slot: v })}
      placeholder="选择设备位"
    />
  )

  let body: React.ReactNode
  if (!project || slots.isPending) body = <Skeleton className="h-24 w-full" />
  else if (!slotItems.length)
    body = (
      <EmptyState
        icon={<MonitorSmartphone {...icon} aria-hidden />}
        title="这个项目还没有设备位"
        description="先在「设备」里为要装终端的位置新建设备位，就能在这里看它的屏幕"
        action={
          <Link
            to="/devices"
            search={{ p: project.id } as never}
            className={buttonClass('secondary', 'sm')}
          >
            去新建设备位
          </Link>
        }
      />
    )
  else if (preview.error)
    body = (
      <EmptyState
        icon={<MonitorSmartphone {...icon} aria-hidden />}
        title={toUserFacingError(preview.error).reason}
        description={toUserFacingError(preview.error).action}
        action={
          <Button variant="secondary" size="sm" onClick={() => void preview.refetch()}>
            重试
          </Button>
        }
      />
    )
  else if (!preview.data) body = <Skeleton className="h-24 w-full" />
  else if (!preview.data.content)
    body = (
      <EmptyState
        icon={<MonitorSmartphone {...icon} aria-hidden />}
        title={
          preview.data.empty?.reason === 'no_release'
            ? '还没有已发布的内容'
            : preview.data.empty?.reason === 'no_basemap'
              ? '还没有可用的底图'
              : '草稿内容整理失败'
        }
        description={preview.data.empty?.detail}
        action={
          source === 'published' ? (
            <Button variant="secondary" size="sm" onClick={() => setSearch({ source: 'draft' })}>
              改看草稿
            </Button>
          ) : undefined
        }
      />
    )
  else
    body = (
      <Previewer
        key={`${preview.data.slot.id}`}
        data={preview.data}
        orient={search.orient}
        onOrient={(o) => setSearch({ orient: o })}
        debugOpen={search.debug !== '0'}
        onDebug={(open) => setSearch({ debug: open ? undefined : '0' })}
        lastRefresh={lastRefresh}
        refreshing={preview.isFetching}
      />
    )

  return (
    <Page
      title="终端预览"
      description="和设备屏幕上一模一样，所有按钮都能点；改了点位或外观，切到「草稿」就能马上看到"
      className="max-w-none"
      actions={
        <Link
          to="/devices"
          search={{ p: project?.id } as never}
          className={buttonClass('ghost', 'sm')}
        >
          <ArrowLeft {...icon} aria-hidden />
          回到设备
        </Link>
      }
    >
      <div
        className="flex flex-wrap items-center gap-3"
        role="toolbar"
        aria-label="预览设置"
        data-testid="preview-toolbar"
      >
        <div style={{ width: 224 }}>{toolbarSlot}</div>
        <Segmented<Source>
          className="shrink-0"
          aria-label="看哪份内容"
          testId="preview-source"
          value={source}
          onChange={(v) => setSearch({ source: v })}
          options={[
            { value: 'published', label: '已发布' },
            { value: 'draft', label: '草稿' },
          ]}
        />
      </div>
      {body}
    </Page>
  )
}

function Previewer({
  data,
  orient,
  onOrient,
  debugOpen,
  onDebug,
  lastRefresh,
  refreshing,
}: {
  data: DevicePreview
  orient: Orient | undefined
  onOrient: (o: Orient) => void
  debugOpen: boolean
  onDebug: (open: boolean) => void
  lastRefresh: number | null
  refreshing: boolean
}) {
  const content = data.content as NonNullable<DevicePreview['content']>
  const model = useMemo(() => new GuideModel(content, data.filesBase), [content, data.filesBase])
  const [session, act] = useGuideSession(model)
  const [theme, setTheme] = useState<ThemeChoice>('auto')
  const [font, setFont] = useState<FontChoice>('auto')
  const [hit, setHit] = useState<Hit | null>(null)
  const [nav, setNav] = useState<NavResult | null>(null)
  const onNav = useCallback((n: NavResult | null) => setNav(n), [])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  // 屏幕规格 → 方向：设备位定了竖 / 横就用它，auto 时按屏幕像素
  const screen = data.slot.screen
  const natural: Orient =
    data.slot.orientation === 'portrait' || data.slot.orientation === 'landscape'
      ? data.slot.orientation
      : screen && screen.widthPx > screen.heightPx
        ? 'landscape'
        : 'portrait'
  const orientation = orient ?? natural

  // 可用区域 → 每设计单位多少 CSS 像素
  const stage = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const read = () => setAvail({ w: el.clientWidth, h: el.clientHeight })
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const fit = fitScreen(screen, orientation, avail)

  // 主题：定制按时段切换，或固定；预览可以手动看白天 / 夜间
  const rt = model.runtime
  const minute = (() => {
    const hhmm = new Intl.DateTimeFormat('en-GB', {
      timeZone: model.manifest.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(now))
    return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
  })()
  const autoTheme: 'light' | 'dark' =
    rt.theme.mode === 'timed' && rt.theme.lightFrom && rt.theme.darkFrom
      ? (() => {
          const l =
            Number(rt.theme.lightFrom.slice(0, 2)) * 60 + Number(rt.theme.lightFrom.slice(3))
          const d = Number(rt.theme.darkFrom.slice(0, 2)) * 60 + Number(rt.theme.darkFrom.slice(3))
          const inLight = l < d ? minute >= l && minute < d : minute >= l || minute < d
          return inLight ? 'light' : 'dark'
        })()
      : rt.theme.mode === 'light'
        ? 'light'
        : 'dark'
  const termTheme = theme === 'auto' ? autoTheme : theme

  // 字号：物理尺寸系数（钳制后）× 字体档；游客开了大字至少「大」
  const tier = font === 'auto' ? rt.fontScale : font
  const tierMul = { standard: 1, large: 1.25, xlarge: 1.5 }[tier]
  const fs =
    fontCoefficient(screen?.diagonalInches) *
    (session.largeText ? Math.max(tierMul, 1.25) : tierMul)

  const standby = model.standbyAt(now)
  const standbyIdle = standby?.idleSeconds ?? null
  const recenter = recenterSecondsOf(model.terminal)
  // 闲置：无操作 idleHome 秒回首页（前 10 秒倒计时），干净首页再 idleAttract 秒进屏保
  const phase = idlePhase(
    now - session.lastTouch,
    rt.idle.homeSeconds,
    // 开了待机播放时，它的秒数从最后一次触摸算起，换算成「回首页之后再等多久」
    standbyIdle != null ? standbyIdle - rt.idle.homeSeconds : rt.idle.attractSeconds,
    isClean(session, model),
  )
  useEffect(() => {
    if (session.mode === 'attract') return
    if (phase.kind === 'reset') act.resetToHome()
    else if (phase.kind === 'attract') act.enterAttract()
    // biome-ignore lint/correctness/useExhaustiveDependencies: 只随阶段变化
  }, [phase.kind])

  // 点击命中：捕获阶段读最近的 data-hit；地图空白处换算成底图像素
  const screenRef = useRef<HTMLDivElement>(null)
  const onPointer = (e: React.MouseEvent) => {
    const wokeFromAttract = act.touch()
    const target = e.target as HTMLElement
    const el = target.closest<HTMLElement>('[data-hit]')
    const mapEl = target.closest<HTMLElement>('[data-testid="term-map"]')
    let x: number | null = null
    let y: number | null = null
    const what = wokeFromAttract
      ? '屏保：第一下只唤醒，不当作点击'
      : (el?.dataset.hit ?? (mapEl ? '地图空白处' : '空白处'))
    if (mapEl && !el) {
      const r = mapEl.getBoundingClientRect()
      x = Math.round(((e.clientX - r.left) / fit.u) * 10) / 10
      y = Math.round(((e.clientY - r.top) / fit.u) * 10) / 10
    }
    setHit({ what, at: Date.now(), x, y })
    if (wokeFromAttract) {
      e.stopPropagation()
      e.preventDefault()
    }
  }

  const device = content.device
  const fileCount = content.manifest.files.length
  return (
    <div className="flex min-h-0 flex-col gap-3 desktop:flex-row" data-testid="device-preview">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3" role="toolbar" aria-label="屏幕设置">
          <Segmented<Orient>
            className="shrink-0"
            aria-label="屏幕方向"
            testId="preview-orient"
            value={orientation}
            onChange={onOrient}
            options={[
              { value: 'portrait', label: '竖屏' },
              { value: 'landscape', label: '横屏' },
            ]}
          />
          <div style={{ width: 144 }}>
            <Select
              aria-label="界面语言"
              size="sm"
              value={session.lang}
              onValueChange={act.setLang}
              options={model.languages.map((l) => ({ value: l, label: languageName(l, 'zh') }))}
            />
          </div>
          <Segmented<ThemeChoice>
            className="shrink-0"
            aria-label="时段"
            testId="preview-theme"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'auto', label: '自动' },
              { value: 'light', label: '白天' },
              { value: 'dark', label: '夜间' },
            ]}
          />
          <Segmented<FontChoice>
            className="shrink-0"
            aria-label="字体档"
            testId="preview-font"
            value={font}
            onChange={setFont}
            options={[
              { value: 'auto', label: '默认' },
              { value: 'standard', label: '标准' },
              { value: 'large', label: '大' },
              { value: 'xlarge', label: '特大' },
            ]}
          />
          <Button
            variant="secondary"
            size="sm"
            leading={<Moon {...icon} aria-hidden />}
            onClick={act.enterAttract}
            disabled={session.mode === 'attract'}
          >
            模拟无人待机
          </Button>
          <Button
            variant="ghost"
            size="sm"
            leading={<RotateCcw {...icon} aria-hidden />}
            onClick={act.resetToHome}
          >
            回到首页
          </Button>
          <Button
            variant="ghost"
            size="sm"
            leading={<Bug {...icon} aria-hidden />}
            aria-expanded={debugOpen}
            onClick={() => onDebug(!debugOpen)}
          >
            {debugOpen ? '收起调试' : '调试'}
          </Button>
        </div>
        <div
          ref={stage}
          className="zj-dp-stage rounded-card border border-line-hairline bg-surface-sunken p-4"
          style={{ height: 'calc(100dvh - 300px)', minHeight: 420 }}
        >
          {fit.u > 0 && (
            // biome-ignore lint/a11y/noStaticElementInteractions: 只在捕获阶段记录点击命中，交互在里面的按钮上
            <div ref={screenRef} onClickCapture={onPointer} role="presentation">
              <TerminalScreen
                model={model}
                session={session}
                act={act}
                w={fit.w}
                h={fit.h}
                u={fit.u}
                theme={termTheme}
                fs={fs}
                now={now}
                idleLeft={
                  phase.kind === 'countdown' && session.mode !== 'attract' ? phase.left : null
                }
                onNav={onNav}
              />
            </div>
          )}
        </div>
      </div>
      {debugOpen && (
        <aside
          className="flex w-full shrink-0 flex-col gap-3 rounded-card border border-line-hairline bg-surface-card p-4 text-small zj-dp-debug"
          aria-label="调试面板"
          data-testid="preview-debug"
        >
          <DebugGroup title="内容版本">
            <DebugRow k="来源" v={data.source === 'draft' ? '草稿（未发布的改动）' : '已发布'} />
            <DebugRow k="版本" v={data.version.label} testId="debug-version" />
            <DebugRow k="整理时间" v={new Date(data.version.builtAt).toLocaleString('zh-CN')} />
            <DebugRow k="内容摘要" v={data.revision.replace(/^draft:/, '').slice(0, 12)} mono />
            <DebugRow
              k="上次自动刷新"
              v={
                refreshing
                  ? '正在刷新…'
                  : lastRefresh
                    ? new Date(lastRefresh).toLocaleTimeString('zh-CN')
                    : '还没有改动'
              }
              testId="debug-refresh"
            />
            <DebugRow k="点位 / 文件" v={`${model.pois.length} 个 / ${fileCount} 个`} />
          </DebugGroup>
          <DebugGroup title="设备层参数">
            <DebugRow k="设备位" v={data.slot.name} />
            <DebugRow
              k="屏幕"
              v={
                screen
                  ? `${screen.widthPx}×${screen.heightPx}${screen.densityDpi ? ` · ${screen.densityDpi}dpi` : ''}${screen.diagonalInches ? ` · ${screen.diagonalInches} 寸` : ''}`
                  : '未填，按 1080×1920'
              }
            />
            <DebugRow k="预览比例" v={`${Math.round(fit.u * 100)}%`} />
            <DebugRow
              k="您在这里"
              v={model.here ? `${Math.round(model.here.x)}, ${Math.round(model.here.y)}` : '没设定'}
            />
            <DebugRow
              k="屏幕朝向"
              v={
                model.headingDeg !== null
                  ? `${Math.round(model.headingDeg)}°（地图不旋转）`
                  : '没设定'
              }
            />
            <DebugRow k="布局" v={`竖屏 ${rt.layoutPortrait} · 横屏 ${rt.layoutLandscape}`} />
            <DebugRow
              k="主题"
              v={`${rt.theme.mode}${rt.theme.mode === 'timed' ? ` ${rt.theme.lightFrom}–${rt.theme.darkFrom}` : ''}`}
            />
            <DebugRow
              k="闲置"
              v={
                standby
                  ? `${rt.idle.homeSeconds} 秒回首页 · 没人碰 ${standby.idleSeconds ?? rt.idle.homeSeconds + rt.idle.attractSeconds} 秒开始待机播放`
                  : `${rt.idle.homeSeconds} 秒回首页 · 再 ${rt.idle.attractSeconds} 秒屏保`
              }
            />
            <DebugRow
              k="待机播放"
              testId="debug-standby"
              v={
                standby
                  ? `${standby.items.length} 项${standby.periodLabel ? ` · 当前时段 ${standby.periodLabel}` : ' · 默认列表'}`
                  : '没开，用地图屏保'
              }
            />
            <DebugRow
              k="地图回中"
              v={recenter > 0 ? `没人碰 ${recenter} 秒回到默认位置` : '关闭'}
            />
            <DebugRow k="定制来源" v={device?.terminal ? '这台设备单独的' : '项目通用'} />
          </DebugGroup>
          <DebugGroup title="最近一次点击">
            <p data-testid="debug-hit" className="text-text-primary">
              {hit ? hit.what : '还没有点击'}
            </p>
            {hit && hit.x !== null && (
              <p className="text-text-muted">
                屏幕位置（设计单位）{hit.x}, {hit.y}
              </p>
            )}
          </DebugGroup>
          <DebugGroup title="路线计算">
            {nav ? (
              <>
                <DebugRow k="耗时" v={`${nav.ms.toFixed(1)} 毫秒`} testId="debug-route-ms" />
                <DebugRow
                  k="结果"
                  v={
                    nav.plan.reachable
                      ? `可达 · ${nav.plan.legs.length} 段${nav.plan.meters !== null ? ` · ${Math.round(nav.plan.meters)} 米` : ' · 无比例尺'}`
                      : `不可达（${nav.plan.reason}）`
                  }
                />
                <DebugRow
                  k="起点"
                  v={
                    !nav.start
                      ? '没接到路网'
                      : 'slotId' in nav.start
                        ? '设备位挂在路网上'
                        : '离「您在这里」最近的路口'
                  }
                />
                {nav.precomputed && <DebugRow k="预计算" v="用了设备层预先算好的路线" />}
              </>
            ) : (
              <p className="text-text-muted">还没有导航。点一个点位，再点「到这去」</p>
            )}
          </DebugGroup>
        </aside>
      )}
    </div>
  )
}

function DebugGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b border-line-hairline pb-3 last:border-b-0">
      <h2 className="text-small font-medium text-text-primary">{title}</h2>
      {children}
    </section>
  )
}

function DebugRow({
  k,
  v,
  mono,
  testId,
}: {
  k: string
  v: string
  mono?: boolean
  testId?: string
}) {
  return (
    <div className="flex justify-between gap-3">
      <span className="shrink-0 text-text-muted">{k}</span>
      <span
        className={cx('min-w-0 truncate text-right text-text-primary', mono && 'font-mono')}
        data-testid={testId}
        title={v}
      >
        {v}
      </span>
    </div>
  )
}
