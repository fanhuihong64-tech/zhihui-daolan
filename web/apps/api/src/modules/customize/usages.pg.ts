import { BRAND_LOGO_VARIANTS, type BrandLogoVariant } from '@zhijing/contract'
import { sql, type Transaction } from '@zhijing/db'
import { brandVariantLabel } from './brand.pg.js'

export interface MediaUsage {
  kind: 'brand' | 'standby'
  label: string
}

/**
 * 媒体在点位以外的引用处（0018）：项目 Logo、终端定制的待机播放（已发布或草稿里）。
 * 媒体库详情页显示它们，删除媒体时也算引用。调用方负责事务与 app.tenant_id。
 */
export async function mediaUsages(tx: Transaction, mediaId: string): Promise<MediaUsage[]> {
  const out: MediaUsage[] = []
  const brands = await tx.execute(sql`select logos from project_brands
    where exists (select 1 from jsonb_each(logos) e where e.value->>'mediaId' = ${mediaId})`)
  for (const row of brands.rows as Array<{ logos: Record<string, { mediaId?: string } | null> }>)
    for (const v of BRAND_LOGO_VARIANTS)
      if (row.logos[v]?.mediaId === mediaId)
        out.push({ kind: 'brand', label: brandVariantLabel(v as BrandLogoVariant) })
  const schemes = await tx.execute(sql`
    select c.scope_kind,
           coalesce(t.name, g.name, s.name, d.name) as name,
           jsonb_path_exists(coalesce(c.published, '{}'::jsonb), '$.**.mediaId ? (@ == $id)', jsonb_build_object('id', ${mediaId}::text)) as live,
           jsonb_path_exists(c.draft, '$.**.mediaId ? (@ == $id)', jsonb_build_object('id', ${mediaId}::text)) as draft
      from terminal_customizations c
      left join device_types t on t.id = c.scope_device_type_id
      left join device_groups g on g.id = c.scope_group_id
      left join device_slots s on s.id = c.scope_slot_id
      left join devices d on d.id = c.scope_device_id
     where jsonb_path_exists(coalesce(c.published, '{}'::jsonb), '$.**.mediaId ? (@ == $id)', jsonb_build_object('id', ${mediaId}::text))
        or jsonb_path_exists(c.draft, '$.**.mediaId ? (@ == $id)', jsonb_build_object('id', ${mediaId}::text))
     order by c.scope_kind, name`)
  for (const r of schemes.rows as Array<{
    scope_kind: string
    name: string | null
    live: boolean
    draft: boolean
  }>) {
    const where =
      r.scope_kind === 'project'
        ? '项目'
        : r.scope_kind === 'device_type'
          ? `设备类型「${r.name ?? ''}」`
          : r.scope_kind === 'group'
            ? `设备组「${r.name ?? ''}」`
            : (r.name ?? '单台')
    out.push({ kind: 'standby', label: `待机播放 · ${where}${r.live ? '' : '（草稿）'}` })
  }
  return out
}
