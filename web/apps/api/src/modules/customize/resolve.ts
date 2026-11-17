import {
  type CustomizePatch,
  customizeLayers,
  type PackageCategory,
  type PackageTerminalConfig,
  resolveCustomization,
  templateById,
  toPackageTerminal,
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

/** 老平台六个默认分类的语义别名：老项目的定制按名称 / 图标映射到项目自己的点位类型 */
const LEGACY_ALIASES: Record<string, readonly string[]> = {
  scenic: ['景点', '景区', '风景'],
  venue: ['场馆', '展馆', '纪念馆', '博物馆'],
  service: ['服务', '游客中心', '问询', '售票', '医疗'],
  toilet: ['厕所', '卫生间', '洗手间'],
  food: ['餐饮', '购物', '商店', '餐厅'],
  transport: ['出入口', '交通', '公交', '停车'],
}

export interface ProjectCategoryCatalog {
  /** 项目点位类型 → 内容包分类（顺序跟项目分类） */
  categories: PackageCategory[]
  /** 每个分类的点位数（没有点位的默认关） */
  counts: Map<string, number>
  /** 老平台默认键 → 项目分类键 */
  legacy: Map<string, string>
}

/**
 * 项目自己的分类（点位类型）→ 内容包分类。顺序按 poi_types.sort；名称按项目启用语种；
 * 图标用类型图标（空 / 不认识时用景点图标）。老终端按 poiIconKeys 兜底匹配，新终端按 poiTypeIds 精确匹配。
 */
export async function projectCategoryCatalog(
  db: Queryable,
  projectId: string,
  languages: readonly string[],
  defaultLanguage: string,
): Promise<ProjectCategoryCatalog> {
  const rows = (
    await db.query<{
      id: string
      icon_key: string | null
      name: Record<string, string | null>
      poi_count: number
    }>(
      `select t.id, t.icon_key, t.name,
              (select count(*)::int from pois p
                where p.type_id = t.id and p.deleted_at is null
                  and p.status in ('active', 'closed') and p.x is not null and p.y is not null) as poi_count
         from poi_types t
        where t.project_id = $1 and t.deleted_at is null
        order by t.sort, t.id`,
      [projectId],
    )
  ).rows
  const enabled = new Set(languages)
  const zhLang = languages.find((l) => l.startsWith('zh')) ?? 'zh-Hans'
  const nameOf = (raw: Record<string, string | null>): { lang: string; text: string }[] => {
    const picked = new Map<string, string>()
    for (const key of Object.keys(raw).sort((a, b) =>
      a === 'zh' ? -1 : b === 'zh' ? 1 : a.localeCompare(b),
    )) {
      const text = raw[key]
      if (typeof text !== 'string' || !text.trim()) continue
      const lang = key === 'zh' ? zhLang : normalizeLang(key)
      if (!enabled.has(lang) || picked.has(lang)) continue
      picked.set(lang, text.trim())
    }
    if (!picked.size && typeof raw.zh === 'string' && raw.zh.trim())
      picked.set(defaultLanguage, raw.zh.trim())
    return [...picked].map(([lang, text]) => ({ lang, text }))
  }
  const categories: PackageCategory[] = []
  const counts = new Map<string, number>()
  for (const row of rows) {
    const iconKey =
      row.icon_key && /^ic_poi_[a-z_]+$/.test(row.icon_key) ? row.icon_key : 'ic_poi_scenic'
    const names = nameOf(row.name ?? {})
    if (!names.length) continue
    categories.push({
      key: row.id,
      iconKey,
      names,
      poiIconKeys: [iconKey],
      poiTypeIds: [row.id],
    })
    counts.set(row.id, row.poi_count)
  }
  // 老项目的六个默认分类 → 同名 / 同图标 / 语义相近的项目分类（一个项目分类只映射一次）
  const legacy = new Map<string, string>()
  const used = new Set<string>()
  for (const def of DEFAULT_CATEGORIES) {
    const aliases = [def.names.find((n) => n.lang === zhLang)?.text, ...(LEGACY_ALIASES[def.key] ?? [])]
      .filter((x): x is string => Boolean(x))
      .map((x) => x.trim())
    const match = categories.find((c) => {
      if (used.has(c.key)) return false
      if (c.poiIconKeys.some((icon) => def.poiIconKeys.includes(icon))) return true
      const zhName = c.names.find((n) => n.lang === zhLang)?.text?.trim() ?? ''
      return aliases.some((a) => zhName === a || zhName.includes(a) || a.includes(zhName))
    })
    if (match) {
      legacy.set(def.key, match.key)
      used.add(match.key)
    }
  }
  return { categories, counts, legacy }
}

/**
 * 老定制（六个平台默认键）换成项目分类键；项目里新增、定制里没提过的分类按项目顺序补在后面。
 * 没有点位的新分类默认关，但保留在列表里（以后加了点位就能打开）。
 */
export function withProjectCategories(
  values: ReturnType<typeof resolveCustomization>['values'],
  catalog: ProjectCategoryCatalog,
): ReturnType<typeof resolveCustomization>['values'] {
  if (catalog.categories.length === 0) return values
  const byKey = new Map(catalog.categories.map((c) => [c.key, c] as const))
  const out: typeof values.categories = []
  const seen = new Set<string>()
  for (const item of values.categories) {
    const key = byKey.has(item.key) ? item.key : catalog.legacy.get(item.key)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push({ key, enabled: item.enabled, name: null })
  }
  for (const c of catalog.categories) {
    if (seen.has(c.key)) continue
    seen.add(c.key)
    out.push({ key: c.key, enabled: (catalog.counts.get(c.key) ?? 0) > 0, name: null })
  }
  return { ...values, categories: out }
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
  const langs = await projectLanguagesOf(db, projectId)
  // 首页分类跟项目自己的点位类型走；老项目的六个平台默认键在 withProjectCategories 里映射过去
  const catalog = await projectCategoryCatalog(
    db,
    projectId,
    langs.languages,
    langs.defaultLanguage,
  )
  const ctx = {
    categories: catalog.categories.length ? catalog.categories : DEFAULT_CATEGORIES,
    ...langs,
  }
  const toTerminal = (values: ReturnType<typeof resolveCustomization>['values']) =>
    toPackageTerminal(withProjectCategories(values, catalog), ctx)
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
  const common = withBrand(toTerminal(resolveCustomization(customizeLayers(base)).values))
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
        toTerminal(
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
        ),
      )
    },
  }
}
