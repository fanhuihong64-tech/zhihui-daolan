import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  CUSTOMIZE_FIELDS,
  CUSTOMIZE_GROUPS,
  type CustomizationScheme,
  type CustomizeDelivery,
  type CustomizeField,
  type CustomizeGroup,
  type CustomizeLayerKind,
  type CustomizeOverview,
  type CustomizePatch,
  type CustomizeScopeKind,
  type CustomizeSlot,
  type CustomizeTemplateRef,
  checkResolved,
  customizeLayers,
  diffCustomization,
  effectiveStandby,
  PLATFORM_CUSTOMIZATION,
  type PoiIconKey,
  resolveCustomization,
  sameValue,
  type TerminalCustomization,
  validatePatch,
} from '@zhijing/contract'
import { homeNotices, selectNotices, standbyNotice } from '@zhijing/core'
import {
  Button,
  Checkbox,
  cx,
  Dialog,
  EmptyState,
  icon,
  Notice,
  Select,
  Tabs,
  Textarea,
  useToast,
} from '@zhijing/ui'
import { Copy, Palette, Save, Upload } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, assetUrl, thumbUrl } from '../api/client.ts'
import { useNotices, usePoiIcons, usePois, usePoiTypes, useSpaces } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { BrandPanel, pickLogo, useBrand } from './customize/brand.tsx'
import { categoryRows } from './customize/categories.ts'
import { CustomizeForm, ownCount, setInPatch } from './customize/form.tsx'
import {
  LAYER_LABEL,
  nearestSize,
  type ScreenSize,
  type SourceNames,
  themeNow,
  valueText,
} from './customize/model.ts'
import {
  type Orientation,
  PreviewCaption,
  type PreviewNotice,
  type PreviewPoi,
  type PreviewScreen,
  PreviewToolbar,
  TerminalPreview,
} from './customize/preview.tsx'
import { Segmented } from './customize/segmented.tsx'
import { SlotList, SlotState } from './customize/slot-list.tsx'
import { useMediaIndex } from './customize/standby.tsx'
import { PreviewDevicePicker } from './device-preview/entry.tsx'
import { formatMoment } from './format.ts'
import { Page, RequirePermission } from './page.tsx'
import { IconOverridesContext } from './space-editor/icon-glyph.tsx'
import { iconOverridesOf } from './space-editor/icon-manager.tsx'
import { DEFAULT_ICON } from './space-editor/markers.ts'
import { LoadError, RowsSkeleton, toUserMessage } from './states.tsx'

type Search = {
  /** project（缺省）/ type / group / slot */
  scope?: string
  id?: string
  /** 批量：勾选的设备位（逗号分隔） */
  slots?: string
  /** brand = 品牌与素材 */
  tab?: string
  group?: string
  /** ⌘K「把韶山终端改成浅色主题」：一份定制覆盖（JSON），打开后填进草稿 */
  set?: string
  /** ⌘K 点名的设备：直接定位到单台 */
  device?: string
}

interface Edit {
  templateId: CustomizeTemplateRef | null
  patch: CustomizePatch
}

const overviewKey = (projectId: string) => ['customize', 'overview', projectId] as const

const CHAIN: readonly CustomizeLayerKind[] = [
  'platform',
  'template',
  'project',
  'device_type',
  'group',
  'slot',
]

/** 层级链：平台默认 › 模板 › 项目 › 设备组 › 单台，正在编辑的这一层用朱砂标出 */
function LayerChain({ current }: { current: CustomizeScopeKind }) {
  const at = CHAIN.indexOf(current === 'device' ? 'slot' : current)
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small" aria-label="覆盖层级">
      {CHAIN.map((l, i) => (
        <li key={l} className="flex items-center gap-2">
          {i > 0 && (
            <span aria-hidden className="text-text-muted">
              ›
            </span>
          )}
          <span
            aria-current={i === at ? 'step' : undefined}
            className={cx(
              i === at
                ? 'font-medium text-accent-primary'
                : i < at
                  ? 'text-text-secondary'
                  : 'text-text-muted',
            )}
          >
            {LAYER_LABEL[l]}
          </span>
        </li>
      ))}
    </ol>
  )
}

function findScheme(o: CustomizeOverview, kind: CustomizeScopeKind, id: string | null) {
  return o.schemes.find((s) => s.scopeKind === kind && (kind === 'project' || s.scopeId === id))
}

/** 本层以上的层用「已发布」，本层用草稿：看到的就是这一层发布后终端上的样子 */
function buildLayers(
  o: CustomizeOverview,
  kind: CustomizeScopeKind,
  id: string | null,
  edit: Edit | null,
) {
  const project = findScheme(o, 'project', null)
  const published = (k: CustomizeScopeKind, ref: string | null) =>
    findScheme(o, k, ref)?.published ?? null
  if (kind === 'project')
    return customizeLayers({ templateId: edit?.templateId ?? null, project: edit?.patch ?? null })
  const base = {
    templateId: project?.publishedTemplateId ?? null,
    project: project?.published ?? null,
  }
  if (kind === 'device_type')
    return customizeLayers({ ...base, deviceType: id ? { id, patch: edit?.patch ?? null } : null })
  if (kind === 'group')
    return customizeLayers({ ...base, groups: id ? [{ id, patch: edit?.patch ?? null }] : [] })
  if (kind === 'slot') {
    const slot = o.slots.find((x) => x.id === id)
    const typeId = slot?.deviceTypeId ?? null
    return customizeLayers({
      ...base,
      deviceType: typeId ? { id: typeId, patch: published('device_type', typeId) } : null,
      groups: (slot?.groupIds ?? []).map((g) => ({ id: g, patch: published('group', g) })),
      device: slot?.deviceId
        ? { id: slot.deviceId, patch: published('device', slot.deviceId) }
        : null,
      slot: id ? { id, patch: edit?.patch ?? null } : null,
    })
  }
  const groups = o.groups
    .filter((g) => id && g.deviceIds.includes(id))
    .map((g) => ({ id: g.id, patch: published('group', g.id) }))
  return customizeLayers({
    ...base,
    groups,
    device: id ? { id, patch: edit?.patch ?? null } : null,
  })
}

function PublishDialog({
  open,
  onOpenChange,
  scopeLabel,
  changes,
  busy,
  onPublish,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  scopeLabel: string
  changes: ReturnType<typeof diffCustomization>
  busy: boolean
  onPublish: (notes: string, deploy: boolean) => void
}) {
  const [notes, setNotes] = useState('')
  const [deploy, setDeploy] = useState(true)
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`发布「${scopeLabel}」的终端定制`}
      description="定稿成新版本；勾选时同时生成内容包，生成好后自动下发到这一层的终端"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="accent"
            loading={busy}
            leading={<Upload {...icon} aria-hidden />}
            onClick={() => onPublish(notes.trim(), deploy)}
          >
            发布
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <section aria-label="和已发布相比" className="flex flex-col gap-2">
          <h3 className="text-small font-medium text-text-secondary">
            和已发布相比 <span className="font-mono tabular-nums">{changes.length}</span> 项变化
          </h3>
          {changes.length === 0 ? (
            <p className="text-small text-text-muted">没有变化，仍会定稿一个新版本</p>
          ) : (
            <ul
              className="flex max-h-(--zj-layout-popover) flex-col overflow-y-auto"
              data-testid="publish-diff"
            >
              {changes.map((c) => (
                <li
                  key={c.field}
                  className="flex flex-col gap-1 border-b border-line-hairline py-2 last:border-b-0 tablet:flex-row tablet:gap-3"
                >
                  <span className="shrink-0 text-small text-text-secondary tablet:w-24">
                    {CUSTOMIZE_FIELDS[c.field].label}
                  </span>
                  <span className="min-w-0 text-small text-text-primary">
                    <span className="text-text-muted">{valueText(c.field, c.before)}</span>
                    {' → '}
                    {valueText(c.field, c.after)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <Textarea
          aria-label="发布说明"
          placeholder="发布说明（可不写）"
          maxLength={200}
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <Checkbox
          label={`生成内容包后自动下发到「${scopeLabel}」`}
          checked={deploy}
          onCheckedChange={(on) => setDeploy(on === true)}
        />
      </div>
    </Dialog>
  )
}

// 与发布页同一口径（B3-5）：已通知 / 待送达 / 还没激活
const DELIVERY_TEXT: Record<CustomizeDelivery['state'], string> = {
  pushing: '已通知 · 正在推送',
  on_reconnect: '待送达 · 上线后自动更新',
  on_activate: '还没激活，激活后直接生效',
}

/** 下发情况的一句话：已通知 2 台正在推送 · 待送达 1 台上线后更新 · 未激活 1 台激活后生效 */
function deliverySummary(list: readonly CustomizeDelivery[]) {
  const n = (s: CustomizeDelivery['state']) => list.filter((d) => d.state === s).length
  return [
    n('pushing') && `已通知 ${n('pushing')} 台正在推送`,
    n('on_reconnect') && `待送达 ${n('on_reconnect')} 台上线后自动更新`,
    n('on_activate') && `未激活 ${n('on_activate')} 台激活后直接生效`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** 发布 / 批量应用后：每台设备位怎么拿到新设置 */
function DeliveryDialog({
  result,
  onClose,
}: {
  result: { title: string; delivery: CustomizeDelivery[]; problem: string | null } | null
  onClose: () => void
}) {
  return (
    <Dialog
      open={!!result}
      onOpenChange={(o) => !o && onClose()}
      title={result?.title ?? ''}
      description={
        result?.problem ??
        (result?.delivery.length ? deliverySummary(result.delivery) : '没有受影响的设备位')
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          知道了
        </Button>
      }
    >
      <ul
        className="flex max-h-(--zj-layout-popover) flex-col overflow-y-auto"
        data-testid="delivery"
      >
        {(result?.delivery ?? []).map((d) => (
          <li
            key={d.slotId}
            className="flex items-center justify-between gap-3 border-b border-line-hairline py-2 text-small last:border-b-0"
          >
            <span className="text-text-primary">{d.slotName}</span>
            <span className={d.state === 'pushing' ? 'text-text-primary' : 'text-text-muted'}>
              {DELIVERY_TEXT[d.state]}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

const STANDBY_KEYS: readonly CustomizeField[] = [
  'standby.enabled',
  'standby.idleSeconds',
  'standby.playlist',
  'standby.add',
  'standby.remove',
  'standby.caption',
]

/** 把一台的待机内容复制到别的设备位（它们原来的待机设置整组换掉，其余单台设置不动） */
function CopyStandbyDialog({
  open,
  onOpenChange,
  from,
  slots,
  busy,
  onCopy,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  from: string
  slots: readonly CustomizeSlot[]
  busy: boolean
  onCopy: (ids: string[]) => void
}) {
  const [ids, setIds] = useState<string[]>([])
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`把「${from}」的待机内容复制到…`}
      description="选中的设备位原来的待机设置整组换成这一套，其余单台设置不动；复制后直接下发"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="accent"
            disabled={!ids.length}
            loading={busy}
            data-testid="copy-confirm"
            onClick={() => onCopy(ids)}
          >
            复制到 {ids.length} 台
          </Button>
        </>
      }
    >
      <ul className="flex max-h-(--zj-layout-popover) flex-col gap-1 overflow-y-auto">
        {slots.map((x) => (
          <li key={x.id} className="flex items-center gap-2">
            <Checkbox
              label={x.name}
              checked={ids.includes(x.id)}
              onCheckedChange={(on) =>
                setIds((all) => (on ? [...all, x.id] : all.filter((i) => i !== x.id)))
              }
            />
            <span className="ml-auto">
              <SlotState slot={x} />
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

type Kind = Exclude<CustomizeScopeKind, 'device'>
const SCOPE_PARAM: Record<Kind, string | undefined> = {
  project: undefined,
  device_type: 'type',
  group: 'group',
  slot: 'slot',
}

/**
 * 终端定制：左边选层（项目 / 设备类型 / 设备组 / 单台与多台）并按分组编辑（每项显示值来自哪一层，可恢复继承），
 * 右边按真机比例预览（竖 / 横、32–86 寸、首页 / 屏保 / 待机播放）。单台按设备位：未激活的也能先定，激活后直接生效；
 * 勾选多台后统一设一套（只写改动的项），只生成一个内容包版本。另一个标签页是项目品牌与素材。
 * 地址参数：?scope=type|group|slot&id=…，?slots=a,b（多台），?tab=brand，?group= 当前分组；⌘K 带 ?set= 与 ?device=。
 */
export function CustomizePage() {
  const { project } = useCurrentProject()
  const session = useSession()
  const search = useSearch({ strict: false }) as Search
  const navigate = useNavigate()
  const client = useQueryClient()
  const { toast } = useToast()
  const projectId = project?.id
  const overview = useQuery({
    queryKey: overviewKey(projectId ?? ''),
    queryFn: () => api.customize.overview({ projectId: projectId as string }),
    enabled: !!projectId,
  })
  const brand = useBrand(projectId)
  const spaces = useSpaces(projectId)
  const pois = usePois(projectId)
  // 终端预览与空间编辑器同一套图标：项目换过的图标按轮廓染色，没换的用内置图标
  const poiIcons = usePoiIcons(projectId)
  const iconOverrides = useMemo(() => iconOverridesOf(poiIcons.data), [poiIcons.data])
  const poiTypes = usePoiTypes(projectId)
  const o = overview.data
  const tab = search.tab === 'brand' ? 'brand' : 'terminal'

  // ⌘K 点名的设备：定位到它所在的设备位
  const legacySlot = search.device
    ? (o?.slots.find((x) => x.deviceId === search.device)?.id ?? null)
    : null
  const kind: Kind = search.device
    ? 'slot'
    : search.scope === 'type'
      ? 'device_type'
      : search.scope === 'group' || search.scope === 'slot'
        ? search.scope
        : 'project'
  const checked = (search.slots ?? '').split(',').filter(Boolean)
  const batch = kind === 'slot' && checked.length >= 2
  const scopeId = batch
    ? null
    : kind === 'project'
      ? null
      : (legacySlot ??
          search.id ??
          (kind === 'slot' ? checked[0] : undefined) ??
          (kind === 'group'
            ? o?.groups[0]?.id
            : kind === 'device_type'
              ? o?.deviceTypes[0]?.id
              : o?.slots[0]?.id)) ||
        null
  const scopeKey = batch ? `batch:${[...checked].sort().join(',')}` : `${kind}:${scopeId ?? ''}`
  const group = (CUSTOMIZE_GROUPS.find((g) => g.id === search.group)?.id ??
    'theme') as CustomizeGroup

  const setSearch = (patch: Partial<Search>) =>
    void navigate({
      to: '/customize',
      search: ((prev: Search & { p?: string }) => ({ ...prev, ...patch })) as never,
      replace: true,
    })

  const scheme: CustomizationScheme | undefined =
    o && !batch ? findScheme(o, kind, scopeId) : undefined
  const serverEdit: Edit = {
    templateId: scheme?.templateId ?? null,
    patch: scheme?.draft ?? {},
  }
  const [edits, setEdits] = useState<Record<string, Edit>>({})
  const edit = edits[scopeKey] ?? serverEdit
  const localDirty =
    !!edits[scopeKey] &&
    !(sameValue(edit.patch, serverEdit.patch) && edit.templateId === serverEdit.templateId)
  const putEdit = (next: Edit) => setEdits((all) => ({ ...all, [scopeKey]: next }))
  const dropEdit = () =>
    setEdits((all) => {
      const { [scopeKey]: _, ...rest } = all
      return rest
    })

  const platform = useMemo<TerminalCustomization>(
    () => ({ ...PLATFORM_CUSTOMIZATION, ...(o?.platform ?? {}) }) as TerminalCustomization,
    [o?.platform],
  )
  // 多台统一设置：上层按项目层算（各台自己的上层可能不同，只写改动的项，各台其余设置保留）
  const layersFor = (e: Edit | null) =>
    o
      ? batch
        ? [
            ...buildLayers(o, 'project', null, {
              templateId: findScheme(o, 'project', null)?.publishedTemplateId ?? null,
              patch: findScheme(o, 'project', null)?.published ?? {},
            }),
            ...(e ? [{ layer: 'slot' as const, ref: null, patch: e.patch }] : []),
          ]
        : buildLayers(o, kind, scopeId, e)
      : []
  const resolved = useMemo(
    () => resolveCustomization(layersFor(edit), platform),
    [o, kind, scopeId, edit, platform, batch],
  )
  const previewCategories = useMemo(
    () => categoryRows(resolved.values.categories, poiTypes.data ?? []),
    [resolved.values.categories, poiTypes.data],
  )
  const parent = useMemo(
    () =>
      resolveCustomization(
        layersFor({ templateId: kind === 'project' ? edit.templateId : null, patch: {} }),
        platform,
      ),
    [o, kind, scopeId, edit.templateId, platform, batch],
  )
  const publishedResolved = useMemo(
    () =>
      resolveCustomization(
        layersFor({
          templateId: scheme?.publishedTemplateId ?? null,
          patch: scheme?.published ?? {},
        }),
        platform,
      ),
    [o, kind, scopeId, scheme, platform, batch],
  )
  const issues = useMemo(
    () => [
      ...validatePatch(edit.patch as Record<string, unknown>).issues,
      ...checkResolved(resolved.values, o?.languages ?? []),
    ],
    [edit.patch, resolved.values, o?.languages],
  )
  const changes = useMemo(
    () => diffCustomization(publishedResolved.values, resolved.values),
    [publishedResolved, resolved],
  )

  const names: SourceNames = useMemo(
    () => ({
      templates: new Map((o?.templates ?? []).map((t) => [t.id, t.name])),
      groups: new Map((o?.groups ?? []).map((g) => [g.id, g.name])),
      devices: new Map((o?.devices ?? []).map((d) => [d.id, d.name])),
      deviceTypes: new Map((o?.deviceTypes ?? []).map((t) => [t.id, t.name])),
      slots: new Map((o?.slots ?? []).map((x) => [x.id, x.name])),
    }),
    [o],
  )
  const slot = kind === 'slot' && !batch ? o?.slots.find((x) => x.id === scopeId) : undefined
  const scopeLabel = batch
    ? `选中的 ${checked.length} 台`
    : kind === 'project'
      ? (o?.projectName ?? project?.name ?? '项目')
      : kind === 'group'
        ? (names.groups.get(scopeId ?? '') ?? '设备组')
        : kind === 'device_type'
          ? `设备类型「${names.deviceTypes.get(scopeId ?? '') ?? ''}」`
          : (slot?.name ?? '单台')

  // 预览：方向与尺寸跟随单台设备位上填的值，其余默认竖屏 55 寸
  const [orientation, setOrientation] = useState<Orientation>('portrait')
  const [size, setSize] = useState<ScreenSize>(55)
  const [screen, setScreen] = useState<PreviewScreen>('home')
  useEffect(() => {
    if (!slot) return
    setSize(nearestSize(slot.diagonalInches))
    if (slot.orientation === 'landscape' || slot.orientation === 'portrait')
      setOrientation(slot.orientation)
  }, [slot])
  useEffect(() => {
    if (group === 'standby') setScreen('standby')
  }, [group])
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  const space = spaces.data?.find((s) => s.basemap) ?? null
  const basemap = space?.basemap
    ? {
        // 预览只需要屏幕大小的图：用 1600 宽缩略，不拉几十 MB 的原图
        url: thumbUrl(space.basemap.assetId, 1600),
        width: space.basemap.width,
        height: space.basemap.height,
      }
    : null
  const previewPois: PreviewPoi[] = useMemo(
    () =>
      (pois.data ?? [])
        .filter((p) => p.spaceId === space?.id && p.status !== 'hidden')
        .sort((a, b) => (a.displayLevel === 'far' ? 0 : 1) - (b.displayLevel === 'far' ? 0 : 1))
        .map((p) => ({
          id: p.id,
          name: p.name.zh,
          icon: (p.iconKey ?? DEFAULT_ICON) as PoiIconKey,
          x: p.pixel.x,
          y: p.pixel.y,
        })),
    [pois.data, space?.id],
  )
  const standbyPois = useMemo(
    () =>
      (pois.data ?? [])
        .filter((p) => p.status !== 'hidden')
        .map((p) => ({ id: p.id, name: p.name.zh })),
    [pois.data],
  )
  // 公告预览：按当前编辑的层算作用范围（项目层只看全部公告；组层加本组；设备位层加它所在组与它自己），
  // 再按与终端同一套规则（@zhijing/core）选生效中的；数据来自公告接口的当前值，发布后终端才真正换上
  const noticesQuery = useNotices(projectId)
  const previewNotices = useMemo(() => {
    const items = noticesQuery.data?.items ?? []
    const slotGroupIds =
      kind === 'slot' && scopeId ? (o?.slots.find((x) => x.id === scopeId)?.groupIds ?? []) : []
    const applicable = items.filter(
      (n) =>
        n.scopeKind === 'all' ||
        (kind === 'group' && n.scopeKind === 'group' && n.scopeGroupId === scopeId) ||
        (kind === 'slot' &&
          ((n.scopeKind === 'group' && slotGroupIds.includes(n.scopeGroupId ?? '')) ||
            (n.scopeKind === 'slot' && n.scopeSlotId === scopeId))),
    )
    const selection = selectNotices(
      applicable,
      now.getTime(),
      noticesQuery.data?.lastPublishedAt ? Date.parse(noticesQuery.data.lastPublishedAt) : null,
    )
    const lang = resolved.values['languages.default'] ?? o?.defaultLanguage ?? 'zh-Hans'
    const fallback = o?.defaultLanguage ?? 'zh-Hans'
    const resolve = (n: (typeof applicable)[number]): PreviewNotice => ({
      id: n.id,
      level: n.level,
      title: n.title[lang] ?? n.title[fallback] ?? Object.values(n.title)[0] ?? '',
      body: n.body[lang] ?? n.body[fallback] ?? Object.values(n.body)[0] ?? '',
    })
    const standby = standbyNotice(selection)
    return { home: homeNotices(selection).map(resolve), standby: standby ? resolve(standby) : null }
  }, [noticesQuery.data, kind, scopeId, o, now, resolved.values])
  const mediaIndex = useMediaIndex(projectId)
  const theme = themeNow(resolved.values, now)
  const logo = pickLogo(brand.data, 'horizontal', theme)
  const squareLogo = pickLogo(brand.data, 'square', theme)
  const firstStandby = effectiveStandby(resolved.values).items[0]
  const standbyMedia = firstStandby?.mediaId ? mediaIndex.get(firstStandby.mediaId) : undefined
  const standbyPreview = firstStandby
    ? {
        url: standbyMedia
          ? standbyMedia.kind === 'image'
            ? assetUrl(standbyMedia.variants.at(-1)?.assetId ?? standbyMedia.assetId)
            : standbyMedia.posterAssetId
              ? assetUrl(standbyMedia.posterAssetId)
              : null
          : null,
        title:
          firstStandby.kind === 'poi'
            ? (standbyPois.find((p) => p.id === firstStandby.poiId)?.name ?? '点位亮点')
            : (standbyMedia?.title ?? ''),
        count: effectiveStandby(resolved.values).items.length,
      }
    : null

  // ⌘K 带来的设置：页面数据到了之后填进当前层草稿一次，然后从地址里拿掉
  const [setNotice, setSetNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!o || !search.set) return
    let parsed: unknown = search.set
    for (let i = 0; i < 2 && typeof parsed === 'string'; i++) {
      try {
        parsed = JSON.parse(parsed)
      } catch {
        break
      }
    }
    if (!parsed || typeof parsed !== 'object') parsed = {}
    const { patch, issues: bad } = validatePatch(parsed as Record<string, unknown>)
    let next = edit.patch
    for (const [k, v] of Object.entries(patch))
      next = setInPatch(next, parent.values, k as CustomizeField, v as never)
    putEdit({ ...edit, patch: next })
    const labels = Object.keys(patch).map((k) => CUSTOMIZE_FIELDS[k as CustomizeField].label)
    setSetNotice(
      labels.length
        ? `已把「${labels.join('、')}」填进草稿，看过预览后保存并发布`
        : (bad[0]?.message ?? '没有认出要改的设置'),
    )
    setSearch({ set: undefined })
  }, [o, search.set])

  const canEdit = can(session, 'release.customize.edit')
  const canPublish = can(session, 'release.version.publish')
  const [busy, setBusy] = useState<'save' | 'publish' | 'discard' | 'copy' | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)
  const [copyOpen, setCopyOpen] = useState(false)
  const [delivered, setDelivered] = useState<{
    title: string
    delivery: CustomizeDelivery[]
    problem: string | null
  } | null>(null)

  const onSet = <K extends CustomizeField>(field: K, value: TerminalCustomization[K]) =>
    putEdit({ ...edit, patch: setInPatch(edit.patch, parent.values, field, value) })
  const onReset = (field: CustomizeField) => {
    const { [field]: _, ...rest } = edit.patch
    putEdit({ ...edit, patch: rest })
  }
  const onPatch = (changes: Partial<Record<CustomizeField, unknown>>) => {
    const next: Record<string, unknown> = { ...edit.patch }
    for (const [k, v] of Object.entries(changes)) {
      if (v === undefined) delete next[k]
      else next[k] = v
    }
    putEdit({ ...edit, patch: next as CustomizePatch })
  }

  const refresh = async () => {
    if (!projectId) return
    await client.invalidateQueries({ queryKey: overviewKey(projectId) })
    void client.invalidateQueries({ queryKey: ['release'] })
  }

  const save = async (): Promise<CustomizationScheme | null> => {
    if (!projectId || batch) return null
    const saved = await api.customize.save({
      projectId,
      scopeKind: kind,
      scopeId: kind === 'project' ? null : scopeId,
      ...(kind === 'project' ? { templateId: edit.templateId } : {}),
      patch: edit.patch as Record<string, unknown>,
      ...(scheme ? { expectedVersion: scheme.version } : {}),
    })
    await client.invalidateQueries({ queryKey: overviewKey(projectId) })
    dropEdit()
    return saved
  }

  const run = async (name: 'save' | 'publish' | 'discard' | 'copy', fn: () => Promise<void>) => {
    setBusy(name)
    try {
      await fn()
    } catch (error) {
      toast({ tone: 'danger', title: toUserMessage(error) })
    } finally {
      setBusy(null)
    }
  }

  const applyBatch = (publish: boolean, notes = '') =>
    run(publish ? 'publish' : 'save', async () => {
      if (!projectId) return
      const r = await api.customize.applyToSlots({
        projectId,
        slotIds: checked,
        patch: edit.patch as Record<string, unknown>,
        publish,
        notes,
      })
      dropEdit()
      await refresh()
      setPublishOpen(false)
      if (publish)
        setDelivered({
          title: `已应用到 ${r.schemes.length} 台`,
          delivery: r.delivery,
          problem: r.problem ? `设置已生效，内容包没有生成：${r.problem.message}` : null,
        })
      else toast({ tone: 'success', title: `已写进 ${r.schemes.length} 台的草稿` })
    })

  const onSave = () =>
    batch
      ? applyBatch(false)
      : run('save', async () => {
          await save()
          toast({ tone: 'success', title: '草稿已保存', description: '发布后才会下发到终端' })
        })

  const onDiscard = () =>
    run('discard', async () => {
      if (scheme?.dirty) await api.customize.discard({ id: scheme.id })
      dropEdit()
      if (projectId) await client.invalidateQueries({ queryKey: overviewKey(projectId) })
      toast({ tone: 'success', title: '已回到已发布的设置' })
    })

  const onPublish = (notes: string, deploy: boolean) =>
    batch
      ? applyBatch(true, notes)
      : run('publish', async () => {
          const target = localDirty || !scheme ? await save() : scheme
          if (!target) return
          const r = await api.customize.publish({ id: target.id, notes, deploy })
          await refresh()
          setPublishOpen(false)
          if (r.problem)
            toast({
              tone: 'neutral',
              title: `定制已发布 v${r.scheme.publishedVersion}，内容包没有生成`,
              description: r.problem.message,
            })
          else if (r.release)
            setDelivered({
              title: `定制已发布 v${r.scheme.publishedVersion}，内容包 v${r.release.seq} 生成好后下发`,
              delivery: r.delivery,
              problem: null,
            })
          else
            toast({
              tone: 'success',
              title: `定制已发布 v${r.scheme.publishedVersion}`,
              description: '没有生成内容包，下次发布内容时一并带上',
            })
        })

  const onCopyStandby = (ids: string[]) =>
    run('copy', async () => {
      if (!projectId) return
      const own = Object.fromEntries(
        STANDBY_KEYS.filter((k) => Object.hasOwn(edit.patch, k)).map((k) => [k, edit.patch[k]]),
      )
      const r = await api.customize.applyToSlots({
        projectId,
        slotIds: ids,
        patch: own,
        reset: STANDBY_KEYS.filter((k) => !Object.hasOwn(own, k)),
        notes: `复制「${slot?.name ?? ''}」的待机内容`,
      })
      await refresh()
      setCopyOpen(false)
      setDelivered({
        title: `已把待机内容复制到 ${r.schemes.length} 台`,
        delivery: r.delivery,
        problem: r.problem ? `设置已生效，内容包没有生成：${r.problem.message}` : null,
      })
    })

  const status = batch
    ? localDirty
      ? `改了 ${Object.keys(edit.patch).length} 项，还没应用`
      : '改哪项就只给这几台写哪项，其余设置各自保留'
    : localDirty
      ? '有未保存的修改'
      : scheme?.dirty
        ? '草稿未发布'
        : scheme?.publishedVersion
          ? `已发布 v${scheme.publishedVersion}${scheme.publishedAt ? ` · ${formatMoment(scheme.publishedAt, now)}` : ''}`
          : '还没有发布过，沿用上层'
  const canPublishNow = batch
    ? canPublish && issues.length === 0 && Object.keys(edit.patch).length > 0
    : canPublish &&
      issues.length === 0 &&
      (localDirty || !!scheme?.dirty || !scheme?.publishedVersion)

  const scopePicker = o && (
    <div className="flex flex-col gap-3" data-testid="scope-picker">
      <Segmented
        aria-label="编辑哪一层"
        testId="scope-kind"
        value={kind}
        onChange={(k) =>
          setSearch({ scope: SCOPE_PARAM[k], id: undefined, device: undefined, slots: undefined })
        }
        options={[
          { value: 'project', label: '整个项目' },
          { value: 'device_type', label: '设备类型' },
          { value: 'group', label: '设备组' },
          { value: 'slot', label: '单台 / 多台' },
        ]}
      />
      {kind === 'device_type' &&
        (o.deviceTypes.length ? (
          <Select
            aria-label="选择设备类型"
            value={scopeId ?? undefined}
            onValueChange={(id) => setSearch({ scope: 'type', id })}
            options={o.deviceTypes.map((t) => ({
              value: t.id,
              label: t.name,
              meta: `${t.slotCount} 台（含待安装）`,
            }))}
          />
        ) : (
          <p className="text-small text-text-muted">项目里还没有设备位，加了设备位就能按类型设置</p>
        ))}
      {kind === 'group' &&
        (o.groups.length ? (
          <Select
            aria-label="选择设备组"
            value={scopeId ?? undefined}
            onValueChange={(id) => setSearch({ scope: 'group', id })}
            options={o.groups.map((g) => ({
              value: g.id,
              label: g.name,
              meta: `${g.deviceIds.length} 台`,
            }))}
          />
        ) : (
          <p className="text-small text-text-muted">还没有设备组：在「发布 → 下发」里按设备建组</p>
        ))}
      {kind === 'slot' && (
        <SlotList
          overview={o}
          current={batch ? null : scopeId}
          checked={checked}
          onOpen={(id) => setSearch({ scope: 'slot', id, slots: undefined, device: undefined })}
          onCheck={(ids) =>
            setSearch({
              scope: 'slot',
              slots: ids.length ? ids.join(',') : undefined,
              id: ids.length === 1 ? ids[0] : ids.length ? undefined : (scopeId ?? undefined),
              device: undefined,
            })
          }
        />
      )}
      {kind === 'project' && (
        <Select
          aria-label="模板"
          disabled={!canEdit}
          value={edit.templateId ?? 'none'}
          onValueChange={(v) =>
            putEdit({ ...edit, templateId: v === 'none' ? null : (v as CustomizeTemplateRef) })
          }
          options={[
            { value: 'none', label: '不用模板', meta: '直接从平台默认改' },
            ...o.templates.map((t) => ({ value: t.id, label: t.name, meta: t.description })),
          ]}
        />
      )}
      <LayerChain current={kind} />
      {slot && (
        <div className="flex flex-wrap items-center gap-2 text-small text-text-secondary">
          <SlotState slot={slot} />
          <span>
            {slot.state === 'pending'
              ? '这台还没激活：现在定好，激活后直接生效'
              : slot.state === 'offline'
                ? '离线：发布后上线自动更新'
                : '在线：发布后马上推送'}
          </span>
          {slot.ownStandby && canEdit && o.slots.length > 1 && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              leading={<Copy {...icon} aria-hidden />}
              onClick={() => setCopyOpen(true)}
            >
              待机内容复制到其他台
            </Button>
          )}
        </div>
      )}
    </div>
  )

  const noTarget = kind !== 'project' && !batch && !scopeId

  return (
    <Page
      title="终端定制"
      description={
        tab === 'brand'
          ? '项目 Logo、品牌色与欢迎语'
          : o
            ? `${scopeLabel} · ${status}`
            : (project?.name ?? '—')
      }
      actions={
        tab === 'terminal' && o && !noTarget && canEdit ? (
          <>
            <PreviewDevicePicker
              projectId={projectId}
              source="draft"
              slotId={kind === 'slot' && !batch ? (scopeId ?? undefined) : undefined}
            />
            {!batch && (localDirty || scheme?.dirty) && (
              <Button variant="ghost" loading={busy === 'discard'} onClick={onDiscard}>
                放弃草稿
              </Button>
            )}
            {batch && localDirty && (
              <Button variant="ghost" onClick={dropEdit}>
                清空改动
              </Button>
            )}
            <Button
              variant="secondary"
              disabled={!localDirty}
              loading={busy === 'save'}
              leading={<Save {...icon} aria-hidden />}
              onClick={onSave}
            >
              {batch ? '只写进草稿' : '保存草稿'}
            </Button>
            {canPublish && (
              <Button
                variant="accent"
                disabled={!canPublishNow}
                leading={<Upload {...icon} aria-hidden />}
                onClick={() => setPublishOpen(true)}
              >
                {batch ? `应用到 ${checked.length} 台并下发` : '发布'}
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      <RequirePermission permission="release.version.read">
        <div className="mb-4 -mt-2">
          <Tabs
            aria-label="终端定制"
            value={tab}
            onValueChange={(t) => setSearch({ tab: t === 'brand' ? 'brand' : undefined })}
            items={[
              { value: 'terminal', label: '终端外观与待机' },
              { value: 'brand', label: '品牌与素材' },
            ]}
          />
        </div>
        {tab === 'brand' ? (
          projectId && (
            <BrandPanel
              projectId={projectId}
              languages={o?.languages ?? ['zh-Hans']}
              canEdit={canEdit}
            />
          )
        ) : overview.error ? (
          <LoadError error={overview.error} onRetry={() => void overview.refetch()} />
        ) : !o ? (
          <RowsSkeleton rows={6} />
        ) : (
          <div className="grid grid-cols-1 gap-6 desktop:grid-cols-12" data-testid="customize-page">
            <section aria-label="定制项" className="flex min-w-0 flex-col gap-4 desktop:col-span-5">
              <div className="rounded-card border border-line-hairline bg-surface-card p-4">
                {scopePicker}
              </div>
              {batch && (
                <div data-testid="batch-notice">
                  <Notice tone="info">
                    统一设置 {checked.length} 台：只把你改的项写进这几台，其余设置各台保留；
                    应用时只生成一个内容包版本
                  </Notice>
                </div>
              )}
              {setNotice && (
                <div data-testid="set-notice">
                  <Notice tone="info">{setNotice}</Notice>
                </div>
              )}
              {!canEdit && (
                <p className="text-small text-text-muted">
                  当前角色只能查看，改定制需要「编辑终端定制」权限
                </p>
              )}
              {noTarget ? (
                <EmptyState
                  icon={<Palette {...icon} aria-hidden />}
                  title={
                    kind === 'group'
                      ? '没有可编辑的设备组'
                      : kind === 'device_type'
                        ? '没有可编辑的设备类型'
                        : '没有可编辑的设备位'
                  }
                  description="先编辑整个项目这一层：项目下的全部终端都会继承"
                />
              ) : (
                <div className="flex flex-col rounded-card border border-line-hairline bg-surface-card px-4 tablet:px-6">
                  <div className="-mx-4 overflow-x-auto px-4 tablet:-mx-6 tablet:px-6 [&_[role=tab]]:shrink-0 [&_[role=tab]]:whitespace-nowrap">
                    <Tabs
                      aria-label="定制分组"
                      value={group}
                      onValueChange={(g) => setSearch({ group: g === 'theme' ? undefined : g })}
                      items={CUSTOMIZE_GROUPS.map((g) => {
                        const n = ownCount(edit.patch, g.id)
                        return n
                          ? { value: g.id, label: g.label, count: n }
                          : { value: g.id, label: g.label }
                      })}
                    />
                  </div>
                  <IconOverridesContext.Provider value={iconOverrides}>
                    <CustomizeForm
                      group={group}
                    resolved={resolved}
                    parent={parent}
                    patch={edit.patch}
                    names={names}
                    languages={o.languages}
                    issues={issues}
                    readOnly={!canEdit}
                    onSet={onSet}
                    onReset={onReset}
                    onPatch={onPatch}
                      projectId={o.projectId}
                      pois={standbyPois}
                      logoColors={brand.data?.logoColors ?? []}
                      projectBrandColor={brand.data?.brandColor ?? null}
                      isProject={kind === 'project'}
                    />
                  </IconOverridesContext.Provider>
                </div>
              )}
            </section>
            <section
              aria-label="终端预览"
              className="order-first flex min-w-0 flex-col gap-3 rounded-card border border-line-hairline bg-surface-raised p-4 tablet:p-6 desktop:sticky desktop:top-4 desktop:order-none desktop:col-span-7 desktop:self-start"
            >
              <PreviewToolbar
                orientation={orientation}
                onOrientation={setOrientation}
                size={size}
                onSize={setSize}
                screen={screen}
                onScreen={setScreen}
              />
              <IconOverridesContext.Provider value={iconOverrides}>
                <TerminalPreview
                  values={resolved.values}
                  orientation={orientation}
                  size={size}
                  screen={screen}
                  projectName={o.projectName}
                  languages={o.languages}
                  defaultLanguage={o.defaultLanguage}
                  basemap={basemap}
                  pois={previewPois}
                  categories={previewCategories}
                  now={now}
                  brandColor={brand.data?.brandColor ?? null}
                  logoUrl={logo?.topbar ?? null}
                  badgeUrl={squareLogo?.saver ?? null}
                  standby={standbyPreview}
                  notices={previewNotices.home}
                  standbyNotice={previewNotices.standby}
                />
              </IconOverridesContext.Provider>
              <PreviewCaption size={size} values={resolved.values} />
            </section>
            <PublishDialog
              open={publishOpen}
              onOpenChange={setPublishOpen}
              scopeLabel={scopeLabel}
              changes={changes}
              busy={busy === 'publish'}
              onPublish={onPublish}
            />
            {slot && (
              <CopyStandbyDialog
                open={copyOpen}
                onOpenChange={setCopyOpen}
                from={slot.name}
                slots={o.slots.filter((x) => x.id !== slot.id)}
                busy={busy === 'copy'}
                onCopy={onCopyStandby}
              />
            )}
            <DeliveryDialog result={delivered} onClose={() => setDelivered(null)} />
          </div>
        )}
      </RequirePermission>
    </Page>
  )
}
