import { ORPCError } from '@orpc/server'
import {
  CUSTOMIZE_TEMPLATES,
  type CustomizationScheme,
  type CustomizeIssue,
  type CustomizeOverview,
  type CustomizePatch,
  type CustomizePublishResult,
  type CustomizeScopeKind,
  type CustomizeTemplateId,
  type CustomizeVersion,
  checkResolved,
  customizeLayers,
  PLATFORM_CUSTOMIZATION,
  type Release,
  resolveCustomization,
  sameValue,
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
  eq,
  inArray,
  isNull,
  projectLanguages,
  projects,
  releases,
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

  async #labels(tx: Tx, projectId: string, projectName: string) {
    const groups = await tx
      .select({ id: deviceGroups.id, name: deviceGroups.name, deviceIds: deviceGroups.deviceIds })
      .from(deviceGroups)
      .where(and(eq(deviceGroups.projectId, projectId), isNull(deviceGroups.deletedAt)))
      .orderBy(asc(deviceGroups.id))
    const devs = await tx
      .select({
        id: devices.id,
        name: devices.name,
        slotName: deviceSlots.name,
        screen: deviceSlots.screen,
        orientation: deviceSlots.orientation,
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
    return { projectName, groups, devices: devs }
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
      scopeId: r.scopeGroupId ?? r.scopeDeviceId ?? null,
      scopeLabel: label,
      templateId: (r.templateId as CustomizeTemplateId | null) ?? null,
      draft: r.draft as CustomizePatch,
      publishedTemplateId: (r.publishedTemplateId as CustomizeTemplateId | null) ?? null,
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
    const labels = await this.#labels(tx, projectId, projectName)
    const names = await this.#names(
      tx,
      rows.flatMap((r) => [r.publishedBy, r.updatedBy]),
    )
    const labelOf = (r: TerminalCustomizationRow) =>
      r.scopeKind === 'project'
        ? projectName
        : r.scopeKind === 'group'
          ? (labels.groups.find((g) => g.id === r.scopeGroupId)?.name ?? '设备组')
          : (labels.devices.find((d) => d.id === r.scopeDeviceId)?.name ?? '设备')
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
      return {
        projectId: project.id,
        projectName: project.name,
        ...langs,
        platform: PLATFORM_CUSTOMIZATION,
        templates: CUSTOMIZE_TEMPLATES.map((t) => ({
          id: t.id as CustomizeTemplateId,
          name: t.name,
          description: t.description,
          patch: t.patch,
        })),
        schemes,
        groups: labels.groups,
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
    let groups: Array<{ id: string; patch: CustomizePatch | null }> = []
    if (scope.kind === 'group' && scope.id) groups = [{ id: scope.id, patch: draft.patch }]
    if (scope.kind === 'device' && scope.id) {
      const deviceId = scope.id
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
      groups = rows
        .filter((r) => r.scopeKind === 'group' && r.scopeGroupId && ids.has(r.scopeGroupId))
        .map((r) => ({ id: r.scopeGroupId as string, patch: r.published as CustomizePatch | null }))
    }
    return customizeLayers({
      templateId: isProject ? draft.templateId : (project?.publishedTemplateId ?? null),
      project: isProject ? draft.patch : ((project?.published as CustomizePatch | null) ?? null),
      groups,
      device: scope.kind === 'device' && scope.id ? { id: scope.id, patch: draft.patch } : null,
    })
  }

  async #validate(
    tx: Tx,
    project: { id: string; languages: string[] },
    scope: { kind: CustomizeScopeKind; id: string | null },
    templateId: string | null,
    raw: Record<string, unknown>,
  ): Promise<CustomizePatch> {
    const { patch, issues } = validatePatch(raw)
    if (templateId && scope.kind !== 'project')
      issues.push({ field: 'templateId', message: '模板只能在项目层选，设备组与单台只写覆盖项' })
    if (!issues.length) {
      const { languages } = await this.#languages(tx, project)
      const { values } = resolveCustomization(
        await this.#chain(tx, project.id, scope, { templateId, patch }),
      )
      const touched = new Set<string>(Object.keys(patch))
      issues.push(
        ...checkResolved(values, languages).filter(
          (i: CustomizeIssue) => scope.kind === 'project' || touched.has(i.field),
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
    const [d] = await tx
      .select({ id: devices.id, name: devices.name })
      .from(devices)
      .where(and(eq(devices.id, id), eq(devices.projectId, projectId), isNull(devices.deletedAt)))
    if (!d) throw contractError('DEVICE_NOT_FOUND', { deviceId: id })
    return { id: d.id, label: d.name }
  }

  async save(
    actor: CustomizeActor,
    input: {
      projectId: string
      scopeKind: CustomizeScopeKind
      scopeId?: string | null | undefined
      templateId?: CustomizeTemplateId | null | undefined
      patch: Record<string, unknown>
      expectedVersion?: number | undefined
    },
  ): Promise<CustomizationScheme> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const project = await this.#project(tx, actor, input.projectId)
      const target = await this.#scopeTarget(tx, project.id, input.scopeKind, input.scopeId)
      const scopeCond =
        input.scopeKind === 'project'
          ? eq(terminalCustomizations.scopeKind, 'project')
          : input.scopeKind === 'group'
            ? eq(terminalCustomizations.scopeGroupId, target.id as string)
            : eq(terminalCustomizations.scopeDeviceId, target.id as string)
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
        { kind: cur.scopeKind as CustomizeScopeKind, id: cur.scopeGroupId ?? cur.scopeDeviceId },
        cur.templateId,
        cur.draft as Record<string, unknown>,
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
      const target = await this.#labels(tx, project.id, project.name)
      const label =
        cur.scopeKind === 'project'
          ? '项目默认'
          : cur.scopeKind === 'group'
            ? `设备组「${target.groups.find((g) => g.id === cur.scopeGroupId)?.name ?? ''}」`
            : (target.devices.find((d) => d.id === cur.scopeDeviceId)?.name ?? '单台')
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
      return {
        row: updated as TerminalCustomizationRow,
        versionId: (ver as { id: string }).id,
        project,
        label,
        version,
      }
    })

    let release: Release | null = null
    let problem: CustomizePublishResult['problem'] = null
    if (input.deploy) {
      if (!this.#releases) problem = { code: 'SERVICE_UNAVAILABLE', message: '发布服务未启用' }
      else {
        const r = published.row
        try {
          release = await this.#releases.create(actor, {
            projectId: published.project.id,
            notes:
              `终端外观（${published.label}）v${published.version}${input.notes ? `：${input.notes}` : ''}`.slice(
                0,
                500,
              ),
            autoRollout:
              r.scopeKind === 'project'
                ? { targetKind: 'all' }
                : r.scopeKind === 'group'
                  ? { targetKind: 'group', targetGroupId: r.scopeGroupId }
                  : { targetKind: 'device', targetDeviceId: r.scopeDeviceId },
          })
        } catch (error) {
          if (!(error instanceof ORPCError)) throw error
          const issues = (error.data as { issues?: Array<{ message: string }> } | undefined)?.issues
          problem = {
            code: error.code,
            message: issues?.length
              ? `${error.message}：${issues.map((i) => i.message).join('；')}`
              : error.message,
          }
        }
      }
    }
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
      return { scheme: schemes[0] as CustomizationScheme, release, problem }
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
          templateId: (v.templateId as CustomizeTemplateId | null) ?? null,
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
