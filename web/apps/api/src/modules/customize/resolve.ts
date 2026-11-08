import {
  type CustomizePatch,
  customizeLayers,
  type PackageTerminalConfig,
  resolveCustomization,
  toPackageTerminal,
} from '@zhijing/contract'
import { DEFAULT_CATEGORIES, normalizeLang, type Queryable } from '@zhijing/pack'

interface SchemeRow {
  scope_kind: 'project' | 'group' | 'device'
  scope_group_id: string | null
  scope_device_id: string | null
  published_template_id: string | null
  published: CustomizePatch
}

/** 项目语种：与内容包收集同一规则（project_languages 已启用的，默认在前；没有时用 projects.languages） */
export async function projectLanguagesOf(db: Queryable, projectId: string) {
  const rows = (
    await db.query<{ lang: string }>(
      `select lang from project_languages
        where project_id = $1 and deleted_at is null and enabled
        order by is_default desc, sort, lang`,
      [projectId],
    )
  ).rows
  const langs = rows.length
    ? rows.map((r) => normalizeLang(r.lang))
    : (
        (
          await db.query<{ languages: string[] }>('select languages from projects where id = $1', [
            projectId,
          ])
        ).rows[0]?.languages ?? []
      ).map(normalizeLang)
  const languages = [...new Set(langs)]
  return { languages, defaultLanguage: languages[0] ?? 'zh-Hans' }
}

/**
 * 发布时用的终端定制：只取已发布的方案。
 * common = 平台默认 → 模板 → 项目；forSlot = 再叠这个设备位上设备所在的设备组与单台层。
 * 设备位上绑过多台设备（含已退役）时按最新的一台（ID 最大）算。调用方负责事务与 app.tenant_id。
 */
export function loadPublishedTerminal(db: Queryable, projectId: string) {
  return loadTerminal(db, projectId, 'published')
}

/**
 * 终端定制：published 只取已发布的方案（发布用）；draft 取各层草稿（终端网页预览的「草稿」模式，未保存过草稿的层用已发布的）。
 */
export async function loadTerminal(
  db: Queryable,
  projectId: string,
  which: 'published' | 'draft',
): Promise<{
  common: PackageTerminalConfig
  forSlot: (slot: { id: string; deviceIds: string[] }) => PackageTerminalConfig | null
}> {
  const schemes = (
    await db.query<SchemeRow>(
      which === 'published'
        ? `select scope_kind, scope_group_id, scope_device_id, published_template_id, published
             from terminal_customizations
            where project_id = $1 and published is not null`
        : `select scope_kind, scope_group_id, scope_device_id,
                  template_id as published_template_id, draft as published
             from terminal_customizations
            where project_id = $1`,
      [projectId],
    )
  ).rows
  const groups = (
    await db.query<{ id: string; device_ids: string[] }>(
      `select id, device_ids::text[] as device_ids from device_groups
        where project_id = $1 and deleted_at is null order by id`,
      [projectId],
    )
  ).rows
  const ctx = { categories: DEFAULT_CATEGORIES, ...(await projectLanguagesOf(db, projectId)) }
  const project = schemes.find((s) => s.scope_kind === 'project')
  const groupPatch = new Map(
    schemes.filter((s) => s.scope_kind === 'group').map((s) => [s.scope_group_id, s.published]),
  )
  const devicePatch = new Map(
    schemes.filter((s) => s.scope_kind === 'device').map((s) => [s.scope_device_id, s.published]),
  )
  const base = {
    templateId: project?.published_template_id ?? null,
    project: project?.published ?? null,
  }
  const common = toPackageTerminal(resolveCustomization(customizeLayers(base)).values, ctx)
  return {
    common,
    forSlot(slot) {
      const deviceId = [...slot.deviceIds].sort().at(-1)
      if (!deviceId) return null
      const own = groups
        .filter((g) => g.device_ids.includes(deviceId) && groupPatch.has(g.id))
        .map((g) => ({ id: g.id, patch: groupPatch.get(g.id) }))
      const mine = devicePatch.get(deviceId)
      if (!own.length && !mine) return null
      return toPackageTerminal(
        resolveCustomization(
          customizeLayers({
            ...base,
            groups: own,
            device: mine ? { id: deviceId, patch: mine } : null,
          }),
        ).values,
        ctx,
      )
    },
  }
}
