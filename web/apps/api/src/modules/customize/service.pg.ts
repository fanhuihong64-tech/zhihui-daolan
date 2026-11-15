import { ORPCError } from '@orpc/server'
import {
  CUSTOMIZE_TEMPLATES,
  type CustomizationScheme,
  type CustomizeApplyResult,
  type CustomizeDelivery,
  type CustomizeIssue,
  type CustomizeOverview,
  type CustomizePatch,
  type CustomizePublishResult,
  type CustomizeScopeKind,
  type CustomizeSlot,
  type CustomizeTemplateRef,
  type CustomizeVersion,
  checkResolved,
  customizeLayers,
  DEVICE_ONLINE_WINDOW_SECONDS,
  PLATFORM_CUSTOMIZATION,
  type Release,
  resolveCustomization,
  sameValue,
  templateById,
  validatePatch,
} from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import {
  and,
  asc,
  type Database,
  desc,
  deviceGroups,
  deviceSlots,
  devices,
  deviceTypes,
  eq,
  inArray,
  isNull,
  platformTemplates,
  projectLanguages,
  projects,
  releases,
  sql,
  type TerminalCustomizationRow,
  type Transaction,
  terminalCustomizations,
  terminalCustomizationVersions,
  users,
  withTenant,
} from '@zhijing/db'
import { normalizeLang } from '@zhijing/pack'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { projectScopeCondition } from '../project/repository.pg.js'
import type { ReleaseService } from '../release/service.pg.js'

export interface CustomizeActor {
  tenantId: string
  userId: string | null
  scope: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

type Tx = Transaction
type Labels = Awaited<ReturnType<CustomizeService['labelsFor']>>

/** 一层方案的作用对象叫什么（项目名 / 设备类型 / 设备组 / 设备位 / 设备） */
function scopeLabelOf(
  labels: Labels,
  projectName: string,
  r: Pick<
    TerminalCustomizationRow,
    'scopeKind' | 'scopeGroupId' | 'scopeDeviceId' | 'scopeDeviceTypeId' | 'scopeSlotId'
  >,
) {
  switch (r.scopeKind) {
    case 'project':
      return projectName
    case 'device_type':
      return labels.deviceTypes.find((t) => t.id === r.scopeDeviceTypeId)?.name ?? '设备类型'
    case 'group':
      return labels.groups.find((g) => g.id === r.scopeGroupId)?.name ?? '设备组'
    case 'slot':
      return labels.slots.find((x) => x.id === r.scopeSlotId)?.name ?? '设备位'
    default:
      return labels.devices.find((d) => d.id === r.scopeDeviceId)?.name ?? '设备'
  }
}

/** 这一层在审计与发布说明里的叫法 */
function scopeTitle(labels: Labels, projectName: string, r: TerminalCustomizationRow) {
  const name = scopeLabelOf(labels, projectName, r)
  switch (r.scopeKind) {
    case 'project':
      return '项目默认'
    case 'device_type':
      return `设备类型「${name}」`
    case 'group':
      return `设备组「${name}」`
    default:
      return name
  }
}

/** 设备位 → 怎么拿到新设置：在线马上推、离线上线后、未激活激活后 */
function deliveryOf(
  slots: ReadonlyArray<{ id: string; name: string; state: CustomizeSlot['state'] }>,
): CustomizeDelivery[] {
  return slots.map((x) => ({
    slotId: x.id,
    slotName: x.name,
    state:
      x.state === 'online' ? 'pushing' : x.state === 'offline' ? 'on_reconnect' : 'on_activate',
  }))
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/**
 * 终端定制（M3，终端体验设计 §12）：每层一份方案，草稿随时保存，发布时定稿成新版本并（默认）生成内容包版本、
 * 生成好后自动下发到这一层的作用对象。合并与校验规则都在契约 customize/（纯函数），这里只管存取、权限与发布编排。
 */
export class CustomizeService {
  readonly #db: Database
  readonly #releases: ReleaseService | undefined
  readonly #now: () => Date

  constructor(options: { db: Database; releases?: ReleaseService | undefined; now?: () => Date }) {
    this.#db = options.db
    this.#releases = options.releases
    this.#now = options.now ?? (() => new Date())
  }

  async #project(tx: Tx, actor: CustomizeActor, projectId: string) {
    const [row] = await tx
      .select({ id: projects.id, name: projects.name, languages: projects.languages })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          isNull(projects.deletedAt),
          projectScopeCondition(actor.scope),
        ),
      )
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return row
  }

  async #languages(tx: Tx, project: { id: string; languages: string[] }) {
    const rows = await tx
      .select({ lang: projectLanguages.lang })
      .from(projectLanguages)
      .where(
        and(
          eq(projectLanguages.projectId, project.id),
          isNull(projectLanguages.deletedAt),
          eq(projectLanguages.enabled, true),
        ),
      )
      .orderBy(
        desc(projectLanguages.isDefault),
        asc(projectLanguages.sort),
        asc(projectLanguages.lang),
      )
    const langs = [
      ...new Set((rows.length ? rows.map((r) => r.lang) : project.languages).map(normalizeLang)),
    ]
    return { languages: langs, defaultLanguage: langs[0] ?? 'zh-Hans' }
  }

  async #names(tx: Tx, ids: Array<string | null>) {
    const want = [...new Set(ids.filter((x): x is string => !!x))]
    if (!want.length) return new Map<string, string>()
    const rows = await tx
      .select({ id: users.id, name: users.displayName })
      .from(users)
      .where(inArray(users.id, want))
    return new Map(rows.map((r) => [r.id, r.name]))
  }

  /** 作用对象：设备组、在役设备、全部设备位（含待安装）、用到的设备类型 */
  async labelsFor(tx: Tx, projectId: string, projectName: string) {
    const groups = await tx
      .select({ id: deviceGroups.id, name: deviceGroups.name, deviceIds: deviceGroups.deviceIds })
      .from(deviceGroups)
      .where(and(eq(deviceGroups.projectId, projectId), isNull(deviceGroups.deletedAt)))
      .orderBy(asc(deviceGroups.id))
    const devs = await tx
      .select({
        id: devices.id,
        name: devices.name,
        slotId: devices.slotId,
        slotName: deviceSlots.name,
        screen: deviceSlots.screen,
        orientation: deviceSlots.orientation,
        lastSeenAt: devices.lastSeenAt,
        lastDisconnectedAt: devices.lastDisconnectedAt,
      })
      .from(devices)
      .leftJoin(deviceSlots, eq(deviceSlots.id, devices.slotId))
      .where(
        and(
          eq(devices.projectId, projectId),
          isNull(devices.deletedAt),
          eq(devices.lifecycle, 'active'),
        ),
      )
      .orderBy(asc(devices.name))
    const slotRows = await tx
      .select({
        id: deviceSlots.id,
        name: deviceSlots.name,
        deviceTypeId: deviceSlots.deviceTypeId,
        typeName: deviceTypes.name,
        typeKey: deviceTypes.key,
        screen: deviceSlots.screen,
        orientation: deviceSlots.orientation,
        status: deviceSlots.status,
      })
      .from(deviceSlots)
      .leftJoin(deviceTypes, eq(deviceTypes.id, deviceSlots.deviceTypeId))
      .where(
        and(
          eq(deviceSlots.projectId, projectId),
          isNull(deviceSlots.deletedAt),
          sql`${deviceSlots.status} <> 'retired'`,
        ),
      )
      .orderBy(asc(deviceSlots.name), asc(deviceSlots.id))
    const now = this.#now().getTime()
    const online = (d: (typeof devs)[number]) =>
      !!d.lastSeenAt &&
      now - d.lastSeenAt.getTime() <= DEVICE_ONLINE_WINDOW_SECONDS * 1000 &&
      (!d.lastDisconnectedAt || d.lastDisconnectedAt < d.lastSeenAt)
    const slots = slotRows.map((r) => {
      const d = devs.find((x) => x.slotId === r.id)
      const screen = r.screen as { diagonalInches?: number | null } | null
      return {
        id: r.id,
        name: r.name,
        deviceTypeId: r.deviceTypeId,
        deviceTypeName: r.typeName ?? null,
        deviceTypeKey: r.typeKey ?? null,
        deviceId: d?.id ?? null,
        deviceName: d?.name ?? null,
        state: (d ? (online(d) ? 'online' : 'offline') : 'pending') as CustomizeSlot['state'],
        groupIds: d ? groups.filter((g) => g.deviceIds.includes(d.id)).map((g) => g.id) : [],
        diagonalInches: typeof screen?.diagonalInches === 'number' ? screen.diagonalInches : null,
        orientation: (r.orientation as CustomizeSlot['orientation']) ?? 'auto',
      }
    })
    const typeMap = new Map<string, { id: string; key: string; name: string; slotCount: number }>()
    for (const sl of slots) {
      if (!sl.deviceTypeId) continue
      const t = typeMap.get(sl.deviceTypeId) ?? {
        id: sl.deviceTypeId,
        key: sl.deviceTypeKey ?? '',
        name: sl.deviceTypeName ?? '设备类型',
        slotCount: 0,
      }
      t.slotCount++
      typeMap.set(sl.deviceTypeId, t)
    }
    // 已有方案的设备类型（设备位都删了也要能看到）
    const schemeTypes = await tx
      .select({ id: deviceTypes.id, key: deviceTypes.key, name: deviceTypes.name })
      .from(terminalCustomizations)
      .innerJoin(deviceTypes, eq(deviceTypes.id, terminalCustomizations.scopeDeviceTypeId))
      .where(eq(terminalCustomizations.projectId, projectId))
    for (const t of schemeTypes) if (!typeMap.has(t.id)) typeMap.set(t.id, { ...t, slotCount: 0 })
    return { projectName, groups, devices: devs, slots, deviceTypes: [...typeMap.values()] }
  }

  #toScheme(
    r: TerminalCustomizationRow,
    label: string,
    names: Map<string, string>,
  ): CustomizationScheme {
    return {
      id: r.id,
      projectId: r.projectId,
      scopeKind: r.scopeKind as CustomizeScopeKind,
      scopeId: r.scopeGroupId ?? r.scopeDeviceTypeId ?? r.scopeSlotId ?? r.scopeDeviceId ?? null,
      scopeLabel: label,
      templateId: (r.templateId as CustomizeTemplateRef | null) ?? null,
      draft: r.draft as CustomizePatch,
      publishedTemplateId: (r.publishedTemplateId as CustomizeTemplateRef | null) ?? null,
      published: (r.published as CustomizePatch | null) ?? null,
      publishedVersion: r.publishedVersion,
      publishedAt: iso(r.publishedAt),
      publishedBy: r.publishedBy ? (names.get(r.publishedBy) ?? null) : null,
      dirty:
        r.publishedVersion === 0
          ? Object.keys(r.draft as object).length > 0 || r.templateId !== null
          : !sameValue(r.draft, r.published) || r.templateId !== r.publishedTemplateId,
      lastReleaseId: r.lastReleaseId,
      updatedAt: r.updatedAt.toISOString(),
      updatedBy: r.updatedBy ? (names.get(r.updatedBy) ?? null) : null,
      version: r.version,
    }
  }

  async #schemes(tx: Tx, rows: TerminalCustomizationRow[], projectId: string, projectName: string) {
    const labels = await this.labelsFor(tx, projectId, projectName)
    const names = await this.#names(
      tx,
      rows.flatMap((r) => [r.publishedBy, r.updatedBy]),
    )
    const labelOf = (r: TerminalCustomizationRow) => scopeLabelOf(labels, projectName, r)
    return { labels, schemes: rows.map((r) => this.#toScheme(r, labelOf(r), names)) }
  }

  async overview(actor: CustomizeActor, projectId: string): Promise<CustomizeOverview> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, projectId)
      const rows = await tx
        .select()
        .from(terminalCustomizations)
        .where(eq(terminalCustomizations.projectId, project.id))
        .orderBy(asc(terminalCustomizations.id))
      const { labels, schemes } = await this.#schemes(tx, rows, project.id, project.name)
      const langs = await this.#languages(tx, project)
      // 模板列表：内置模板 + 平台自建模板（只列启用的；自建模板的有效覆盖 = 基底内置模板 ⊕ 自建覆盖）
      const ownTemplates = await tx
        .select()
        .from(platformTemplates)
        .where(eq(platformTemplates.status, 'active'))
        .orderBy(asc(platformTemplates.createdAt))
      return {
        projectId: project.id,
        projectName: project.name,
        ...langs,
        platform: PLATFORM_CUSTOMIZATION,
        templates: [
          ...CUSTOMIZE_TEMPLATES.map((t) => ({
            id: t.id as CustomizeTemplateRef,
            name: t.name,
            description: t.description,
            patch: t.patch,
          })),
          ...ownTemplates.map((t) => ({
            id: t.id as CustomizeTemplateRef,
            name: t.name,
            description: t.description,
            patch: {
              ...(templateById(t.baseTemplateId)?.patch ?? {}),
              ...(t.patch as CustomizePatch),
            },
          })),
        ],
        schemes,
        groups: labels.groups,
        deviceTypes: labels.deviceTypes.map(({ id, key, name, slotCount }) => ({
          id,
          key,
          name,
          slotCount,
        })),
        slots: labels.slots.map(({ deviceTypeKey: _, ...sl }) => {
          const own = rows.find((r) => r.scopeKind === 'slot' && r.scopeSlotId === sl.id)
          const keys = own
            ? [...Object.keys(own.draft as object), ...Object.keys((own.published as object) ?? {})]
            : []
          return {
            ...sl,
            customized: keys.length > 0,
            ownStandby: keys.some((k) => k.startsWith('standby.') && k !== 'standby.enabled'),
          }
        }),
        devices: labels.devices.map((d) => {
          const screen = d.screen as { diagonalInches?: number | null } | null
          return {
            id: d.id,
            name: d.name,
            slotName: d.slotName ?? null,
            diagonalInches:
              typeof screen?.diagonalInches === 'number' ? screen.diagonalInches : null,
            orientation: (d.orientation as 'portrait' | 'landscape' | 'auto' | null) ?? null,
          }
        }),
      }
    })
  }

  /**
   * 把模板引用解析成有效模板：内置模板直接取；平台自建模板 = 基底内置模板的覆盖 ⊕ 自建覆盖。
   * 找不到返回 null。activeOnly 时停用的自建模板视为不存在（新选用校验用；
   * 已存入方案的引用解析不看状态，避免平台停用模板后已发布项目静默变样）。
   */
  async #templatePatch(
    tx: Tx,
    templateId: string | null,
    activeOnly = false,
  ): Promise<{ id: string; patch: CustomizePatch } | null> {
    if (!templateId) return null
    const builtin = templateById(templateId)
    if (builtin) return { id: builtin.id, patch: builtin.patch }
    const [row] = await tx
      .select()
      .from(platformTemplates)
      .where(eq(platformTemplates.id, templateId))
    if (!row || (activeOnly && row.status !== 'active')) return null
    return {
      id: row.id,
      patch: {
        ...(templateById(row.baseTemplateId)?.patch ?? {}),
        ...(row.patch as CustomizePatch),
      },
    }
  }

  /** 这一层之上的各层（其余层取已发布的；正在编辑的这一层取传入的草稿），用于跨字段检查 */
  async #chain(
    tx: Tx,
    projectId: string,
    scope: { kind: CustomizeScopeKind; id: string | null },
    draft: { templateId: string | null; patch: CustomizePatch },
  ) {
    const rows = await tx
      .select()
      .from(terminalCustomizations)
      .where(eq(terminalCustomizations.projectId, projectId))
    const project = rows.find((r) => r.scopeKind === 'project')
    const isProject = scope.kind === 'project'
    const published = (r: TerminalCustomizationRow | undefined) =>
      (r?.published as CustomizePatch | null | undefined) ?? null
    const groupsOf = async (deviceId: string | null) => {
      if (!deviceId) return []
      const ids = new Set(
        (
          await tx
            .select({ id: deviceGroups.id, deviceIds: deviceGroups.deviceIds })
            .from(deviceGroups)
            .where(and(eq(deviceGroups.projectId, projectId), isNull(deviceGroups.deletedAt)))
        )
          .filter((g) => g.deviceIds.includes(deviceId))
          .map((g) => g.id),
      )
      return rows
        .filter((r) => r.scopeKind === 'group' && r.scopeGroupId && ids.has(r.scopeGroupId))
        .map((r) => ({ id: r.scopeGroupId as string, patch: published(r) }))
    }
    const base = {
      templateId: isProject ? draft.templateId : (project?.publishedTemplateId ?? null),
      template: await this.#templatePatch(
        tx,
        isProject ? draft.templateId : (project?.publishedTemplateId ?? null),
      ),
      project: isProject ? draft.patch : published(project),
    }
    if (scope.kind === 'device_type' && scope.id)
      return customizeLayers({ ...base, deviceType: { id: scope.id, patch: draft.patch } })
    if (scope.kind === 'group' && scope.id)
      return customizeLayers({ ...base, groups: [{ id: scope.id, patch: draft.patch }] })
    if (scope.kind === 'slot' && scope.id) {
      const [slot] = await tx
        .select({ typeId: deviceSlots.deviceTypeId })
        .from(deviceSlots)
        .where(eq(deviceSlots.id, scope.id))
      const [dev] = await tx
        .select({ id: devices.id })
        .from(devices)
        .where(
          and(
            eq(devices.slotId, scope.id),
            eq(devices.lifecycle, 'active'),
            isNull(devices.deletedAt),
          ),
        )
      const typeRow = rows.find(
        (r) => r.scopeKind === 'device_type' && r.scopeDeviceTypeId === slot?.typeId,
      )
      const legacy = rows.find((r) => r.scopeKind === 'device' && r.scopeDeviceId === dev?.id)
      return customizeLayers({
        ...base,
        deviceType: typeRow && slot?.typeId ? { id: slot.typeId, patch: published(typeRow) } : null,
        groups: await groupsOf(dev?.id ?? null),
        device: legacy && dev ? { id: dev.id, patch: published(legacy) } : null,
        slot: { id: scope.id, patch: draft.patch },
      })
    }
    if (scope.kind === 'device' && scope.id)
      return customizeLayers({
        ...base,
        groups: await groupsOf(scope.id),
        device: { id: scope.id, patch: draft.patch },
      })
    return customizeLayers(base)
  }

  async #validate(
    tx: Tx,
    project: { id: string; languages: string[] },
    scope: { kind: CustomizeScopeKind; id: string | null },
    templateId: string | null,
    raw: Record<string, unknown>,
    /** 这一层已存的模板引用（草稿与已发布）：沿用它们不要求模板仍启用，换新模板才要求启用中 */
    keptTemplateIds: ReadonlyArray<string | null> = [],
  ): Promise<CustomizePatch> {
    const { patch, issues } = validatePatch(raw)
    if (templateId && scope.kind !== 'project')
      issues.push({ field: 'templateId', message: '模板只能在项目层选，设备组与单台只写覆盖项' })
    if (
      templateId &&
      scope.kind === 'project' &&
      !(await this.#templatePatch(tx, templateId, !keptTemplateIds.includes(templateId)))
    )
      issues.push({ field: 'templateId', message: '模板不存在或已停用' })
    if (!issues.length) {
      const { languages } = await this.#languages(tx, project)
      const { values } = resolveCustomization(
        await this.#chain(tx, project.id, scope, { templateId, patch }),
      )
      // 下层只报和它改的项相关的问题（同一组：standby.*、theme.*…）
      const touched = new Set<string>(Object.keys(patch).map((k) => k.split('.')[0] as string))
      issues.push(
        ...checkResolved(values, languages).filter(
          (i: CustomizeIssue) =>
            scope.kind === 'project' || touched.has(i.field.split('.')[0] as string),
        ),
      )
    }
    if (issues.length) throw contractError('CUSTOMIZE_INVALID', { issues })
    return patch
  }

  async #scopeTarget(
    tx: Tx,
    projectId: string,
    kind: CustomizeScopeKind,
    id: string | null | undefined,
  ): Promise<{ id: string | null; label: string | null }> {
    if (kind === 'project') return { id: null, label: null }
    if (!id)
      throw kind === 'group'
        ? contractError('DEVICE_GROUP_NOT_FOUND')
        : kind === 'slot'
          ? contractError('DEVICE_SLOT_NOT_FOUND')
          : kind === 'device_type'
            ? contractError('DEVICE_TYPE_NOT_FOUND')
            : contractError('DEVICE_NOT_FOUND', { deviceId: '' })
    if (kind === 'group') {
      const [g] = await tx
        .select({ id: deviceGroups.id, name: deviceGroups.name })
        .from(deviceGroups)
        .where(
          and(
            eq(deviceGroups.id, id),
            eq(deviceGroups.projectId, projectId),
            isNull(deviceGroups.deletedAt),
          ),
        )
      if (!g) throw contractError('DEVICE_GROUP_NOT_FOUND')
      return { id: g.id, label: g.name }
    }
    if (kind === 'device_type') {
      const [t] = await tx
        .select({ id: deviceTypes.id, name: deviceTypes.name })
        .from(deviceTypes)
        .where(eq(deviceTypes.id, id))
      if (!t) throw contractError('DEVICE_TYPE_NOT_FOUND')
      return { id: t.id, label: `设备类型「${t.name}」` }
    }
    if (kind === 'slot') {
      const [sl] = await tx
        .select({ id: deviceSlots.id, name: deviceSlots.name })
        .from(deviceSlots)
        .where(
          and(
            eq(deviceSlots.id, id),
            eq(deviceSlots.projectId, projectId),
            isNull(deviceSlots.deletedAt),
          ),
        )
      if (!sl) throw contractError('DEVICE_SLOT_NOT_FOUND')
      return { id: sl.id, label: sl.name }
    }
    const [d] = await tx
      .select({ id: devices.id, name: devices.name })
      .from(devices)
      .where(and(eq(devices.id, id), eq(devices.projectId, projectId), isNull(devices.deletedAt)))
    if (!d) throw contractError('DEVICE_NOT_FOUND', { deviceId: id })
    return { id: d.id, label: d.name }
  }

  #scopeCond(kind: CustomizeScopeKind, id: string | null) {
    switch (kind) {
      case 'project':
        return eq(terminalCustomizations.scopeKind, 'project')
      case 'device_type':
        return and(
          eq(terminalCustomizations.scopeKind, 'device_type'),
          eq(terminalCustomizations.scopeDeviceTypeId, id as string),
        )
      case 'group':
        return eq(terminalCustomizations.scopeGroupId, id as string)
      case 'slot':
        return and(
          eq(terminalCustomizations.scopeKind, 'slot'),
          eq(terminalCustomizations.scopeSlotId, id as string),
        )
      default:
        return and(
          eq(terminalCustomizations.scopeKind, 'device'),
          eq(terminalCustomizations.scopeDeviceId, id as string),
        )
    }
  }

  async save(
    actor: CustomizeActor,
    input: {
      projectId: string
      scopeKind: CustomizeScopeKind
      scopeId?: string | null | undefined
      templateId?: CustomizeTemplateRef | null | undefined
      patch: Record<string, unknown>
      expectedVersion?: number | undefined
    },
  ): Promise<CustomizationScheme> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, input.projectId)
      const target = await this.#scopeTarget(tx, project.id, input.scopeKind, input.scopeId)
      const scopeCond = this.#scopeCond(input.scopeKind, target.id)
      const [existing] = await tx
        .select()
        .from(terminalCustomizations)
        .where(and(eq(terminalCustomizations.projectId, project.id), scopeCond))
        .for('update')
      if (input.expectedVersion !== undefined && (existing?.version ?? 0) !== input.expectedVersion)
        throw contractError('VERSION_CONFLICT', {
          currentVersion: existing?.version ?? 0,
          updatedAt: (existing?.updatedAt ?? this.#now()).toISOString(),
          updatedBy: existing?.updatedBy ?? null,
        })
      const templateId =
        input.templateId === undefined ? (existing?.templateId ?? null) : input.templateId
      const patch = await this.#validate(
        tx,
        project,
        { kind: input.scopeKind, id: target.id },
        templateId,
        input.patch,
        [existing?.templateId ?? null, existing?.publishedTemplateId ?? null],
      )
      const now = this.#now()
      let row: TerminalCustomizationRow
      if (existing) {
        const [updated] = await tx
          .update(terminalCustomizations)
          .set({
            draft: patch,
            templateId,
            version: existing.version + 1,
            updatedBy: actor.userId,
            updatedAt: now,
          })
          .where(eq(terminalCustomizations.id, existing.id))
          .returning()
        row = updated as TerminalCustomizationRow
      } else {
        const [created] = await tx
          .insert(terminalCustomizations)
          .values({
            id: uuidv7(now.getTime()),
            tenantId: actor.tenantId,
            projectId: project.id,
            scopeKind: input.scopeKind,
            scopeGroupId: input.scopeKind === 'group' ? target.id : null,
            scopeDeviceId: input.scopeKind === 'device' ? target.id : null,
            scopeDeviceTypeId: input.scopeKind === 'device_type' ? target.id : null,
            scopeSlotId: input.scopeKind === 'slot' ? target.id : null,
            templateId,
            draft: patch,
            version: 1,
            updatedBy: actor.userId,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
        row = created as TerminalCustomizationRow
      }
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.customize.saved',
        targetType: 'project',
        targetId: project.id,
        targetLabel: `${project.name} · 终端外观（${target.label ?? '项目默认'}）`,
        ...(existing ? { before: { templateId: existing.templateId, draft: existing.draft } } : {}),
        after: { templateId, draft: patch },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      const { schemes } = await this.#schemes(tx, [row], project.id, project.name)
      return schemes[0] as CustomizationScheme
    })
  }

  async #row(tx: Tx, actor: CustomizeActor, id: string) {
    const [row] = await tx
      .select()
      .from(terminalCustomizations)
      .where(eq(terminalCustomizations.id, id))
    if (!row) throw contractError('CUSTOMIZE_NOT_FOUND')
    try {
      return { row, project: await this.#project(tx, actor, row.projectId) }
    } catch {
      throw contractError('CUSTOMIZE_NOT_FOUND')
    }
  }

  async discard(actor: CustomizeActor, id: string): Promise<CustomizationScheme> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const { row, project } = await this.#row(tx, actor, id)
      const [updated] = await tx
        .update(terminalCustomizations)
        .set({
          draft: row.published ?? {},
          templateId: row.publishedTemplateId,
          version: row.version + 1,
          updatedBy: actor.userId,
          updatedAt: this.#now(),
        })
        .where(eq(terminalCustomizations.id, row.id))
        .returning()
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.customize.discarded',
        targetType: 'project',
        targetId: project.id,
        targetLabel: `${project.name} · 终端外观`,
        before: { draft: row.draft, templateId: row.templateId },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      const { schemes } = await this.#schemes(
        tx,
        [updated as TerminalCustomizationRow],
        project.id,
        project.name,
      )
      return schemes[0] as CustomizationScheme
    })
  }

  async publish(
    actor: CustomizeActor,
    input: { id: string; notes: string; deploy: boolean },
  ): Promise<CustomizePublishResult> {
    const published = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const { row, project } = await this.#row(tx, actor, input.id)
      const [locked] = await tx
        .select()
        .from(terminalCustomizations)
        .where(eq(terminalCustomizations.id, row.id))
        .for('update')
      const cur = locked as TerminalCustomizationRow
      // 发布前按当前各层再校验一遍（上层可能在保存之后变了）
      await this.#validate(
        tx,
        project,
        {
          kind: cur.scopeKind as CustomizeScopeKind,
          id: cur.scopeGroupId ?? cur.scopeDeviceTypeId ?? cur.scopeSlotId ?? cur.scopeDeviceId,
        },
        cur.templateId,
        cur.draft as Record<string, unknown>,
        // 已发布的模板停用后照常能再发布（只改覆盖项时）；新换的停用模板仍拒收
        [cur.publishedTemplateId],
      )
      const now = this.#now()
      const version = cur.publishedVersion + 1
      const [updated] = await tx
        .update(terminalCustomizations)
        .set({
          published: cur.draft,
          publishedTemplateId: cur.templateId,
          publishedVersion: version,
          publishedAt: now,
          publishedBy: actor.userId,
          version: cur.version + 1,
          updatedAt: now,
        })
        .where(eq(terminalCustomizations.id, cur.id))
        .returning()
      const [ver] = await tx
        .insert(terminalCustomizationVersions)
        .values({
          id: uuidv7(now.getTime()),
          tenantId: actor.tenantId,
          customizationId: cur.id,
          version,
          templateId: cur.templateId,
          patch: cur.draft,
          notes: input.notes,
          createdBy: actor.userId,
          createdAt: now,
        })
        .returning({ id: terminalCustomizationVersions.id })
      const labels = await this.labelsFor(tx, project.id, project.name)
      const label = scopeTitle(labels, project.name, cur)
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'release.customize.published',
        targetType: 'project',
        targetId: project.id,
        targetLabel: `${project.name} · 终端外观（${label}）v${version}`,
        after: { version, templateId: cur.templateId, patch: cur.draft, notes: input.notes },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      // B3-5：这一版只动了屏保素材 → standby；其它（主题、字体、欢迎语…）→ customize
      const prevPatch = (cur.published ?? {}) as Record<string, unknown>
      const nextPatch = (cur.draft ?? {}) as Record<string, unknown>
      const changedKeys = [
        ...new Set([...Object.keys(prevPatch), ...Object.keys(nextPatch)]),
      ].filter((k) => JSON.stringify(prevPatch[k]) !== JSON.stringify(nextPatch[k]))
      const noticeKind =
        changedKeys.length > 0 && changedKeys.every((k) => k.startsWith('standby.'))
          ? ('standby' as const)
          : ('customize' as const)
      return {
        row: updated as TerminalCustomizationRow,
        versionId: (ver as { id: string }).id,
        project,
        label,
        version,
        labels,
        noticeKind,
      }
    })

    const r = published.row
    const slots = published.labels.slots
    const affected =
      r.scopeKind === 'project'
        ? slots
        : r.scopeKind === 'device_type'
          ? slots.filter((x) => x.deviceTypeId === r.scopeDeviceTypeId)
          : r.scopeKind === 'group'
            ? slots.filter((x) => r.scopeGroupId && x.groupIds.includes(r.scopeGroupId))
            : r.scopeKind === 'slot'
              ? slots.filter((x) => x.id === r.scopeSlotId)
              : slots.filter((x) => x.deviceId === r.scopeDeviceId)
    const slotDevice = r.scopeKind === 'slot' ? (affected[0]?.deviceId ?? null) : null
    const { release, problem } = input.deploy
      ? await this.#deploy(
          actor,
          published.project.id,
          `终端外观（${published.label}）v${published.version}${input.notes ? `：${input.notes}` : ''}`,
          r.scopeKind === 'group'
            ? {
                targetKind: 'group',
                targetGroupId: r.scopeGroupId,
                noticeKind: published.noticeKind,
              }
            : r.scopeKind === 'device'
              ? {
                  targetKind: 'device',
                  targetDeviceId: r.scopeDeviceId,
                  noticeKind: published.noticeKind,
                }
              : slotDevice
                ? {
                    targetKind: 'device',
                    targetDeviceId: slotDevice,
                    noticeKind: published.noticeKind,
                  }
                : // 项目、设备类型、未激活的设备位：下发到全部设备（新激活的设备会自动加入这次下发）
                  { targetKind: 'all', noticeKind: published.noticeKind },
        )
      : { release: null, problem: null }
    const delivery = release ? deliveryOf(affected) : []
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      let row = published.row
      if (release) {
        const [updated] = await tx
          .update(terminalCustomizations)
          .set({ lastReleaseId: release.id })
          .where(eq(terminalCustomizations.id, row.id))
          .returning()
        row = updated as TerminalCustomizationRow
        await tx
          .update(terminalCustomizationVersions)
          .set({ releaseId: release.id })
          .where(eq(terminalCustomizationVersions.id, published.versionId))
      }
      const { schemes } = await this.#schemes(
        tx,
        [row],
        published.project.id,
        published.project.name,
      )
      return { scheme: schemes[0] as CustomizationScheme, release, problem, delivery }
    })
  }

  /** 生成一个内容包版本，生成好后按 autoRollout 自动下发；没生成时给出原因（不抛错，定制照样已发布） */
  async #deploy(
    actor: CustomizeActor,
    projectId: string,
    notes: string,
    autoRollout: {
      targetKind: 'all' | 'group' | 'device'
      targetGroupId?: string | null
      targetDeviceId?: string | null
      /** B3-5：下发提示的种类（只改屏保 → standby），随版本记下，下发时用于「有新内容」提示 */
      noticeKind?: 'customize' | 'standby'
    },
  ): Promise<{ release: Release | null; problem: CustomizePublishResult['problem'] }> {
    if (!this.#releases)
      return { release: null, problem: { code: 'SERVICE_UNAVAILABLE', message: '发布服务未启用' } }
    try {
      const release = await this.#releases.create(actor, {
        projectId,
        notes: notes.slice(0, 500),
        autoRollout,
      })
      return { release, problem: null }
    } catch (error) {
      if (!(error instanceof ORPCError)) throw error
      const issues = (error.data as { issues?: Array<{ message: string }> } | undefined)?.issues
      return {
        release: null,
        problem: {
          code: error.code,
          message: issues?.length
            ? `${error.message}：${issues.map((i) => i.message).join('；')}`
            : error.message,
        },
      }
    }
  }

  /**
   * 批量应用到多台设备位：把 patch 的项写进每台的单台方案草稿（其余单台覆盖保留，reset 的项恢复继承），
   * publish 时逐台定稿并只生成一个内容包版本（下发到全部设备：在线的马上推、离线的上线后、未激活的激活后）。
   */
  async applyToSlots(
    actor: CustomizeActor,
    input: {
      projectId: string
      slotIds: string[]
      patch: Record<string, unknown>
      reset: string[]
      publish: boolean
      notes: string
      canPublish: boolean
    },
  ): Promise<CustomizeApplyResult> {
    if (input.publish && !input.canPublish) throw contractError('PERMISSION_DENIED')
    const ids = [...new Set(input.slotIds)]
    const done = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, input.projectId)
      const { patch, issues } = validatePatch(input.patch)
      const unknown = input.reset.filter((k) => !Object.hasOwn(PLATFORM_CUSTOMIZATION, k))
      for (const k of unknown) issues.push({ field: k, message: `没有「${k}」这个定制项` })
      if (issues.length) throw contractError('CUSTOMIZE_INVALID', { issues })
      const labels = await this.labelsFor(tx, project.id, project.name)
      const chosen = ids.map((id) => labels.slots.find((x) => x.id === id))
      if (chosen.some((x) => !x)) throw contractError('DEVICE_SLOT_NOT_FOUND')
      const rows: TerminalCustomizationRow[] = []
      const now = this.#now()
      for (const slot of chosen as Labels['slots']) {
        const [existing] = await tx
          .select()
          .from(terminalCustomizations)
          .where(
            and(eq(terminalCustomizations.projectId, project.id), this.#scopeCond('slot', slot.id)),
          )
          .for('update')
        const next: Record<string, unknown> = { ...((existing?.draft as object) ?? {}), ...patch }
        for (const k of input.reset) delete next[k]
        const draft = await this.#validate(
          tx,
          project,
          { kind: 'slot', id: slot.id },
          null,
          next,
        ).catch((error: unknown) => {
          const data = (error as { code?: string; data?: unknown }).data as
            | { issues?: Array<{ field: string; message: string; suggestion?: string }> }
            | undefined
          if ((error as { code?: string }).code === 'CUSTOMIZE_INVALID' && data?.issues)
            throw contractError('CUSTOMIZE_INVALID', {
              issues: data.issues.map((i) => ({
                field: i.field,
                message: `${slot.name}：${i.message}`,
                ...(i.suggestion ? { suggestion: i.suggestion } : {}),
              })),
            })
          throw error
        })
        const publishVersion = (existing?.publishedVersion ?? 0) + 1
        const values = {
          draft,
          version: (existing?.version ?? 0) + 1,
          updatedBy: actor.userId,
          updatedAt: now,
          ...(input.publish
            ? {
                published: draft,
                publishedTemplateId: null,
                publishedVersion: publishVersion,
                publishedAt: now,
                publishedBy: actor.userId,
              }
            : {}),
        }
        const [row] = existing
          ? await tx
              .update(terminalCustomizations)
              .set(values)
              .where(eq(terminalCustomizations.id, existing.id))
              .returning()
          : await tx
              .insert(terminalCustomizations)
              .values({
                id: uuidv7(now.getTime()),
                tenantId: actor.tenantId,
                projectId: project.id,
                scopeKind: 'slot',
                scopeSlotId: slot.id,
                createdAt: now,
                ...values,
              })
              .returning()
        const saved = row as TerminalCustomizationRow
        if (input.publish)
          await tx.insert(terminalCustomizationVersions).values({
            id: uuidv7(now.getTime()),
            tenantId: actor.tenantId,
            customizationId: saved.id,
            version: publishVersion,
            templateId: null,
            patch: draft,
            notes: input.notes,
            createdBy: actor.userId,
            createdAt: now,
          })
        rows.push(saved)
      }
      const fields = [...Object.keys(patch), ...input.reset]
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: input.publish ? 'release.customize.published' : 'release.customize.saved',
        targetType: 'project',
        targetId: project.id,
        targetLabel: `${project.name} · 终端外观（批量 ${chosen.length} 台）`,
        after: { slotIds: ids, patch, reset: input.reset, notes: input.notes },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return { project, rows, chosen: chosen as Labels['slots'], fields }
    })
    const { release, problem } = input.publish
      ? await this.#deploy(
          actor,
          done.project.id,
          `终端外观（批量 ${done.chosen.length} 台）${input.notes ? `：${input.notes}` : ''}`,
          { targetKind: 'all', noticeKind: 'customize' },
        )
      : { release: null, problem: null }
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      let rows = done.rows
      if (release) {
        const order = new Map(rows.map((r, i) => [r.id, i]))
        rows = (
          await tx
            .update(terminalCustomizations)
            .set({ lastReleaseId: release.id })
            .where(
              inArray(
                terminalCustomizations.id,
                rows.map((r) => r.id),
              ),
            )
            .returning()
        ).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
        await tx
          .update(terminalCustomizationVersions)
          .set({ releaseId: release.id })
          .where(
            and(
              inArray(
                terminalCustomizationVersions.customizationId,
                rows.map((r) => r.id),
              ),
              isNull(terminalCustomizationVersions.releaseId),
            ),
          )
      }
      const { schemes } = await this.#schemes(tx, rows, done.project.id, done.project.name)
      return {
        schemes,
        release,
        problem,
        delivery: release ? deliveryOf(done.chosen) : [],
      }
    })
  }

  async versions(actor: CustomizeActor, id: string): Promise<{ items: CustomizeVersion[] }> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const { row } = await this.#row(tx, actor, id)
      const rows = await tx
        .select({
          v: terminalCustomizationVersions,
          seq: releases.seq,
        })
        .from(terminalCustomizationVersions)
        .leftJoin(releases, eq(releases.id, terminalCustomizationVersions.releaseId))
        .where(eq(terminalCustomizationVersions.customizationId, row.id))
        .orderBy(desc(terminalCustomizationVersions.version))
      const names = await this.#names(
        tx,
        rows.map((r) => r.v.createdBy),
      )
      return {
        items: rows.map(({ v, seq }) => ({
          version: v.version,
          templateId: (v.templateId as CustomizeTemplateRef | null) ?? null,
          patch: v.patch as CustomizePatch,
          notes: v.notes,
          releaseId: v.releaseId,
          releaseSeq: seq ?? null,
          createdAt: v.createdAt.toISOString(),
          createdBy: v.createdBy ? (names.get(v.createdBy) ?? null) : null,
        })),
      }
    })
  }
}
