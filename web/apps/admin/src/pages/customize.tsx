import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  CUSTOMIZE_FIELDS,
  CUSTOMIZE_GROUPS,
  type CustomizationScheme,
  type CustomizeField,
  type CustomizeGroup,
  type CustomizeLayerKind,
  type CustomizeOverview,
  type CustomizePatch,
  type CustomizeScopeKind,
  type CustomizeTemplateId,
  checkResolved,
  customizeLayers,
  diffCustomization,
  PLATFORM_CUSTOMIZATION,
  type PoiIconKey,
  resolveCustomization,
  sameValue,
  type TerminalCustomization,
  validatePatch,
} from '@zhijing/contract'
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
import { Palette, Save, Upload } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, thumbUrl } from '../api/client.ts'
import { usePois, useSpaces } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { CustomizeForm, ownCount, setInPatch } from './customize/form.tsx'
import {
  LAYER_LABEL,
  nearestSize,
  type ScreenSize,
  type SourceNames,
  valueText,
} from './customize/model.ts'
import {
  type Orientation,
  PreviewCaption,
  type PreviewPoi,
  type PreviewScreen,
  PreviewToolbar,
  TerminalPreview,
} from './customize/preview.tsx'
import { Segmented } from './customize/segmented.tsx'
import { PreviewDevicePicker } from './device-preview/entry.tsx'
import { formatMoment } from './format.ts'
import { Page, RequirePermission } from './page.tsx'
import { DEFAULT_ICON } from './space-editor/markers.ts'
import { LoadError, RowsSkeleton, toUserMessage } from './states.tsx'

type Search = {
  scope?: string
  id?: string
  group?: string
  /** ⌘K「把韶山终端改成浅色主题」：一份定制覆盖（JSON），打开后填进草稿 */
  set?: string
  /** ⌘K 点名的设备：直接定位到单台 */
  device?: string
}

interface Edit {
  templateId: CustomizeTemplateId | null
  patch: CustomizePatch
}

const overviewKey = (projectId: string) => ['customize', 'overview', projectId] as const

const CHAIN: readonly CustomizeLayerKind[] = ['platform', 'template', 'project', 'group', 'device']

/** 层级链：平台默认 › 模板 › 项目 › 设备组 › 单台，正在编辑的这一层用朱砂标出 */
function LayerChain({ current }: { current: CustomizeScopeKind }) {
  const at = CHAIN.indexOf(current)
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
            aria-current={l === current ? 'step' : undefined}
            className={cx(
              l === current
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
  if (kind === 'group')
    return customizeLayers({ ...base, groups: id ? [{ id, patch: edit?.patch ?? null }] : [] })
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

/**
 * 终端定制（M3）：左边按分组编辑（每项显示值来自哪一层，可恢复继承），右边按真机比例预览（竖 / 横、32–86 寸）。
 * 层级 平台默认 → 模板 → 项目 → 设备组 → 单台；保存只改这一层的草稿，发布后随内容包下发。
 * 地址参数：?scope=group|device&id=…，?group= 当前分组；⌘K 带 ?set=（定制覆盖 JSON）与 ?device=。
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
  const spaces = useSpaces(projectId)
  const pois = usePois(projectId)
  const o = overview.data

  const kind: CustomizeScopeKind = search.device
    ? 'device'
    : search.scope === 'group' || search.scope === 'device'
      ? search.scope
      : 'project'
  const scopeId =
    kind === 'project'
      ? null
      : (((search.device ?? search.id) ||
          (kind === 'group' ? o?.groups[0]?.id : o?.devices[0]?.id)) ??
        null)
  const scopeKey = `${kind}:${scopeId ?? ''}`
  const group = (CUSTOMIZE_GROUPS.find((g) => g.id === search.group)?.id ??
    'theme') as CustomizeGroup

  const setSearch = (patch: Partial<Search>) =>
    void navigate({
      to: '/customize',
      search: ((prev: Search & { p?: string }) => ({ ...prev, ...patch })) as never,
      replace: true,
    })

  const scheme: CustomizationScheme | undefined = o ? findScheme(o, kind, scopeId) : undefined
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
  const resolved = useMemo(
    () => resolveCustomization(o ? buildLayers(o, kind, scopeId, edit) : [], platform),
    [o, kind, scopeId, edit, platform],
  )
  const parent = useMemo(
    () =>
      resolveCustomization(
        o
          ? buildLayers(o, kind, scopeId, {
              templateId: kind === 'project' ? edit.templateId : null,
              patch: {},
            })
          : [],
        platform,
      ),
    [o, kind, scopeId, edit.templateId, platform],
  )
  const publishedResolved = useMemo(
    () =>
      resolveCustomization(
        o
          ? buildLayers(o, kind, scopeId, {
              templateId: scheme?.publishedTemplateId ?? null,
              patch: scheme?.published ?? {},
            })
          : [],
        platform,
      ),
    [o, kind, scopeId, scheme, platform],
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
    }),
    [o],
  )
  const device = kind === 'device' ? o?.devices.find((d) => d.id === scopeId) : undefined
  const scopeLabel =
    kind === 'project'
      ? (o?.projectName ?? project?.name ?? '项目')
      : kind === 'group'
        ? (names.groups.get(scopeId ?? '') ?? '设备组')
        : (device?.name ?? '单台')

  // 预览：方向与尺寸跟随单台设备位上填的值，其余默认竖屏 55 寸
  const [orientation, setOrientation] = useState<Orientation>('portrait')
  const [size, setSize] = useState<ScreenSize>(55)
  const [screen, setScreen] = useState<PreviewScreen>('home')
  useEffect(() => {
    if (!device) return
    setSize(nearestSize(device.diagonalInches))
    if (device.orientation === 'landscape' || device.orientation === 'portrait')
      setOrientation(device.orientation)
  }, [device])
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

  // ⌘K 带来的设置：页面数据到了之后填进当前层草稿一次，然后从地址里拿掉
  const [setNotice, setSetNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!o || !search.set) return
    // 路由把字符串参数按 JSON 编码；手写的地址可能多包或少包一层引号，解到对象为止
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
    // 只在带着 set 打开时执行一次
  }, [o, search.set])

  const canEdit = can(session, 'release.customize.edit')
  const canPublish = can(session, 'release.version.publish')
  const [busy, setBusy] = useState<'save' | 'publish' | 'discard' | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)

  const onSet = <K extends CustomizeField>(field: K, value: TerminalCustomization[K]) =>
    putEdit({ ...edit, patch: setInPatch(edit.patch, parent.values, field, value) })
  const onReset = (field: CustomizeField) => {
    const { [field]: _, ...rest } = edit.patch
    putEdit({ ...edit, patch: rest })
  }

  const save = async (): Promise<CustomizationScheme | null> => {
    if (!projectId) return null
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

  const run = async (name: 'save' | 'publish' | 'discard', fn: () => Promise<void>) => {
    setBusy(name)
    try {
      await fn()
    } catch (error) {
      toast({ tone: 'danger', title: toUserMessage(error) })
    } finally {
      setBusy(null)
    }
  }

  const onSave = () =>
    run('save', async () => {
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
    run('publish', async () => {
      const target = localDirty || !scheme ? await save() : scheme
      if (!target) return
      const r = await api.customize.publish({ id: target.id, notes, deploy })
      if (projectId) {
        await client.invalidateQueries({ queryKey: overviewKey(projectId) })
        void client.invalidateQueries({ queryKey: ['release'] })
      }
      setPublishOpen(false)
      if (r.problem)
        toast({
          tone: 'neutral',
          title: `定制已发布 v${r.scheme.publishedVersion}，内容包没有生成`,
          description: r.problem.message,
        })
      else
        toast({
          tone: 'success',
          title: `定制已发布 v${r.scheme.publishedVersion}`,
          description: r.release
            ? `内容包 v${r.release.seq} 生成好后自动下发到「${scopeLabel}」`
            : '没有生成内容包，下次发布内容时一并带上',
        })
    })

  const status = localDirty
    ? '有未保存的修改'
    : scheme?.dirty
      ? '草稿未发布'
      : scheme?.publishedVersion
        ? `已发布 v${scheme.publishedVersion}${scheme.publishedAt ? ` · ${formatMoment(scheme.publishedAt, now)}` : ''}`
        : '还没有发布过，沿用上层'
  const canPublishNow =
    canPublish &&
    issues.length === 0 &&
    (localDirty || !!scheme?.dirty || !scheme?.publishedVersion)

  const scopePicker = o && (
    <div className="flex flex-col gap-3" data-testid="scope-picker">
      <Segmented
        aria-label="编辑哪一层"
        testId="scope-kind"
        value={kind}
        onChange={(k) =>
          setSearch({ scope: k === 'project' ? undefined : k, id: undefined, device: undefined })
        }
        options={[
          { value: 'project', label: '项目' },
          { value: 'group', label: '设备组' },
          { value: 'device', label: '单台' },
        ]}
      />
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
      {kind === 'device' &&
        (o.devices.length ? (
          <Select
            aria-label="选择设备"
            value={scopeId ?? undefined}
            onValueChange={(id) => setSearch({ scope: 'device', id, device: undefined })}
            options={o.devices.map((d) => ({
              value: d.id,
              label: d.name,
              meta: d.slotName ?? '未装到设备位',
            }))}
          />
        ) : (
          <p className="text-small text-text-muted">项目里还没有设备：先在「设备」里认领终端</p>
        ))}
      {kind === 'project' && (
        <Select
          aria-label="模板"
          disabled={!canEdit}
          value={edit.templateId ?? 'none'}
          onValueChange={(v) =>
            putEdit({ ...edit, templateId: v === 'none' ? null : (v as CustomizeTemplateId) })
          }
          options={[
            { value: 'none', label: '不用模板', meta: '直接从平台默认改' },
            ...o.templates.map((t) => ({ value: t.id, label: t.name, meta: t.description })),
          ]}
        />
      )}
      <LayerChain current={kind} />
    </div>
  )

  const noTarget = kind !== 'project' && !scopeId

  return (
    <Page
      title="终端定制"
      description={o ? `${scopeLabel} · ${status}` : (project?.name ?? '—')}
      actions={
        o && !noTarget && canEdit ? (
          <>
            <PreviewDevicePicker
              projectId={projectId}
              source="draft"
              deviceId={kind === 'device' ? (scopeId ?? undefined) : undefined}
            />
            {(localDirty || scheme?.dirty) && (
              <Button variant="ghost" loading={busy === 'discard'} onClick={onDiscard}>
                放弃草稿
              </Button>
            )}
            <Button
              variant="secondary"
              disabled={!localDirty}
              loading={busy === 'save'}
              leading={<Save {...icon} aria-hidden />}
              onClick={onSave}
            >
              保存草稿
            </Button>
            {canPublish && (
              <Button
                variant="accent"
                disabled={!canPublishNow}
                leading={<Upload {...icon} aria-hidden />}
                onClick={() => setPublishOpen(true)}
              >
                发布
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      <RequirePermission permission="release.version.read">
        {overview.error ? (
          <LoadError error={overview.error} onRetry={() => void overview.refetch()} />
        ) : !o ? (
          <RowsSkeleton rows={6} />
        ) : (
          <div className="grid grid-cols-1 gap-6 desktop:grid-cols-12" data-testid="customize-page">
            <section aria-label="定制项" className="flex min-w-0 flex-col gap-4 desktop:col-span-5">
              <div className="rounded-card border border-line-hairline bg-surface-card p-4">
                {scopePicker}
              </div>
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
                  title={kind === 'group' ? '没有可编辑的设备组' : '没有可编辑的设备'}
                  description="先编辑项目这一层：项目下的全部终端都会继承"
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
                  />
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
                now={now}
              />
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
          </div>
        )}
      </RequirePermission>
    </Page>
  )
}
