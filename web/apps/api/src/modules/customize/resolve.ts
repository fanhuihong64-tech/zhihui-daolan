import type { PackageCategory } from '@zhijing/contract'
import {
  type CustomizePatch,
  customizeLayers,
  type PackageTerminalConfig,
  resolveCustomization,
  templateById,
  toPackageTerminal,
  typeCategoryKey,
} from '@zhijing/contract'
import { DEFAULT_CATEGORIES, normalizeLang, type Queryable } from '@zhijing/pack'

interface SchemeRow {
  scope_kind: 'project' | 'device_type' | 'group' | 'slot' | 'device'
  scope_group_id: string | null
  scope_device_id: string | null
  scope_device_type_id: string | null
  scope_slot_id: string | null
  published_template_id: string | null
  published: CustomizePatch
}

/**
 * 模板引用 → 有效模板：内置直接取；平台自建 = 基底内置模板的覆盖 ⊕ 自建覆盖。
 * 与后台定制服务同一口径；已存入方案的引用不看平台模板的启停状态。
 */
async function templatePatchOf(db: Queryable, templateId: string | null) {
  if (!templateId) return null
  const builtin = templateById(templateId)
  if (builtin) return { id: builtin.id, patch: builtin.patch }
  const row = (
    await db.query<{ id: string; base_template_id: string; patch: CustomizePatch }>(
      'select id, base_template_id, patch from platform_templates where id = $1',
      [templateId],
    )
  ).rows[0]
  if (!row) return null
  return {
    id: row.id,
    patch: { ...(templateById(row.base_template_id)?.patch ?? {}), ...row.patch },
  }
}

/** 项目语种：与内容包收集同一规则（project_languages 已启用的，默认在前；没有时用 projects.languages） */
/** 终端分类格子的兜底图标（分类自己没设图标、也没有点位用图标时） */
const FALLBACK_CATEGORY_ICON = 'ic_poi_scenic'
const ICON_KEY = /^ic_poi_[a-z_]+$/

/**
 * 项目分类 → 首页分类（跟随项目分类，t3g）：键 typeCategoryKey(id)，名称取分类的各语种名，
 * 图标取分类的图标键（没有就用这个分类下点位最常用的图标），poiIconKeys 是这个分类下点位用到的图标
 * （旧终端只认它来筛），poiTypeIds 是分类 id 本身（新终端按点位分类筛）。
 */
export async function projectCategoriesOf(
  db: Queryable,
  projectId: string,
): Promise<Map<string, PackageCategory>> {
  const rows = (
    await db.query<{
      id: string
      name: Record<string, string | null>
      icon_key: string | null
      icons: string[] | null
    }>(
      `select t.id, t.name, t.icon_key,
              (select array_agg(k.icon_key order by k.n desc, k.icon_key) from (
                 select p.icon_key, count(*) as n from pois p
                  where p.deleted_at is null and p.icon_key is not null
                    and (p.type_id = t.id or exists (
                      select 1 from poi_type_links l where l.poi_id = p.id and l.type_id = t.id))
                  group by p.icon_key) k) as icons
         from poi_types t
        where t.project_id = $1 and t.deleted_at is null
        order by t.sort, t.id`,
      [projectId],
    )
  ).rows
  const out = new Map<string, PackageCategory>()
  for (const r of rows) {
    const icons = (r.icons ?? []).filter((k) => ICON_KEY.test(k))
    const names = Object.entries(r.name)
      .filter(([, text]) => typeof text === 'string' && text.trim())
      .map(([lang, text]) => ({ lang: normalizeLang(lang), text: (text as string).trim() }))
    out.set(r.id, {
      key: typeCategoryKey(r.id),
      iconKey:
        r.icon_key && ICON_KEY.test(r.icon_key) ? r.icon_key : (icons[0] ?? FALLBACK_CATEGORY_ICON),
      names,
      poiIconKeys: icons,
      poiTypeIds: [r.id],
    })
  }
  return out
}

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
 * common = 平台默认 → 模板 → 项目；forSlot = 再叠这个设备位的设备类型层、设备所在的设备组、旧的按设备层与设备位层。
 * 未激活的设备位没有设备：只叠设备类型与设备位层（激活后直接生效）。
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
  forSlot: (slot: {
    id: string
    deviceIds: string[]
    deviceTypeId?: string | null
  }) => PackageTerminalConfig | null
}> {
  const schemes = (
    await db.query<SchemeRow>(
      which === 'published'
        ? `select scope_kind, scope_group_id, scope_device_id, scope_device_type_id, scope_slot_id,
                  published_template_id, published
             from terminal_customizations
            where project_id = $1 and published is not null`
        : `select scope_kind, scope_group_id, scope_device_id, scope_device_type_id, scope_slot_id,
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
  const ctx = {
    categories: DEFAULT_CATEGORIES,
    projectCategories: await projectCategoriesOf(db, projectId),
    ...(await projectLanguagesOf(db, projectId)),
  }
  const project = schemes.find((s) => s.scope_kind === 'project')
  const groupPatch = new Map(
    schemes.filter((s) => s.scope_kind === 'group').map((s) => [s.scope_group_id, s.published]),
  )
  const devicePatch = new Map(
    schemes.filter((s) => s.scope_kind === 'device').map((s) => [s.scope_device_id, s.published]),
  )
  const typePatch = new Map(
    schemes
      .filter((s) => s.scope_kind === 'device_type')
      .map((s) => [s.scope_device_type_id, s.published]),
  )
  const slotPatch = new Map(
    schemes.filter((s) => s.scope_kind === 'slot').map((s) => [s.scope_slot_id, s.published]),
  )
  const base = {
    templateId: project?.published_template_id ?? null,
    template: await templatePatchOf(db, project?.published_template_id ?? null),
    project: project?.published ?? null,
  }
  // 定制没另设品牌色时用项目品牌色（品牌页设的）
  const projectColor =
    (
      await db.query<{ brand_color: string | null }>(
        'select brand_color from project_brands where project_id = $1',
        [projectId],
      )
    ).rows[0]?.brand_color ?? null
  const withBrand = (t: PackageTerminalConfig): PackageTerminalConfig =>
    t.brandColor || !projectColor ? t : { ...t, brandColor: projectColor }
  const common = withBrand(
    toPackageTerminal(resolveCustomization(customizeLayers(base)).values, ctx),
  )
  return {
    common,
    forSlot(slot) {
      const deviceId = [...slot.deviceIds].sort().at(-1) ?? null
      const own = deviceId
        ? groups
            .filter((g) => g.device_ids.includes(deviceId) && groupPatch.has(g.id))
            .map((g) => ({ id: g.id, patch: groupPatch.get(g.id) }))
        : []
      const typed = slot.deviceTypeId ? typePatch.get(slot.deviceTypeId) : undefined
      const legacy = deviceId ? devicePatch.get(deviceId) : undefined
      const mine = slotPatch.get(slot.id)
      if (!own.length && !typed && !legacy && !mine) return null
      return withBrand(
        toPackageTerminal(
          resolveCustomization(
            customizeLayers({
              ...base,
              deviceType:
                typed && slot.deviceTypeId ? { id: slot.deviceTypeId, patch: typed } : null,
              groups: own,
              device: legacy && deviceId ? { id: deviceId, patch: legacy } : null,
              slot: mine ? { id: slot.id, patch: mine } : null,
            }),
          ).values,
          ctx,
        ),
      )
    },
  }
}
