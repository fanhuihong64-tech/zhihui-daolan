/**
 * 平台「给客户挂一个已有项目」：把一个项目整份复制到客户租户名下（源项目与源客户的数据一概不动）。
 *
 * 为什么不直接改 projects.tenant_id：空间、点位、类型、媒体、底图版本、路网、别名、语音各自带
 * tenant_id 并受行级安全约束，资产（assets）也是租户资源；只挪项目行会让子表留在原租户，
 * 目标客户按 RLS 一行也读不到，图片与底图瓦片随后也取不出来。这里按 t2l「复制项目」的口径复制一份。
 *
 * 实现：同一个平台事务里切换 app.tenant_id——切到源租户把要用的行读进临时表（临时表不参与 RLS），
 * 再切到目标租户按新 ID 写入；旧 ID → 新 ID 的映射由临时映射表 + join 完成。
 * 设备与发布包不复制（设备属于现场，发布包由客户自己发）。
 */
import type { PlatformProjectCreated } from '@zhijing/contract'
import { and, appendToOutbox, eq, isNull, projects, sql, type Transaction } from '@zhijing/db'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import { projectCodeFromName, suffixedCode } from './codes.js'

export interface AttachActor {
  tenantId: string
  userId: string
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

export interface AttachResult extends PlatformProjectCreated {
  /** 复制了多少行（审计与界面回执用） */
  counts: {
    spaces: number
    pois: number
    types: number
    media: number
    texts: number
    audio: number
    routes: number
    networks: number
    assets: number
  }
}

const count = async (tx: Transaction, table: string) => {
  const r = await tx.execute<{ n: string }>(sql.raw(`select count(*)::text as n from ${table}`))
  return Number(r.rows[0]?.n ?? 0)
}

export async function attachProjectToCustomer(
  tx: Transaction,
  actor: AttachActor,
  input: { customerId: string; sourceProjectId: string; name?: string | undefined },
): Promise<AttachResult> {
  const run = (query: ReturnType<typeof sql>) => tx.execute(query)
  const setTenant = async (id: string) => {
    await run(sql`select set_config('app.tenant_id', ${id}, true)`)
  }

  // 源项目属于哪个客户：SECURITY DEFINER 函数只对平台方开放
  const platformRow = (
    await tx.execute<{ id: string; tenant_id: string; name: string; code: string }>(
      sql`select id, tenant_id, name, code from app_platform_projects() where id = ${input.sourceProjectId}`,
    )
  ).rows[0]
  if (!platformRow) throw contractError('PROJECT_NOT_FOUND', { projectId: input.sourceProjectId })
  const sourceTenant = platformRow.tenant_id
  const sourceName = platformRow.name

  // ── 源租户：把要搬的行读进临时表（on commit drop，事务结束自动清掉） ──
  await setTenant(sourceTenant)
  const stage: [string, ReturnType<typeof sql>][] = [
    [
      'attach_src_project',
      sql`select * from projects where id = ${input.sourceProjectId} and deleted_at is null`,
    ],
    [
      'attach_src_spaces',
      sql`select * from spaces where project_id = ${input.sourceProjectId} and deleted_at is null`,
    ],
    [
      'attach_src_versions',
      sql`select * from basemap_versions where project_id = ${input.sourceProjectId}
          and deleted_at is null and status = 'ready'`,
    ],
    [
      'attach_src_types',
      sql`select * from poi_types where project_id = ${input.sourceProjectId} and deleted_at is null`,
    ],
    [
      'attach_src_languages',
      sql`select * from project_languages where project_id = ${input.sourceProjectId}
          and deleted_at is null`,
    ],
    [
      'attach_src_media',
      sql`select * from media_assets where project_id = ${input.sourceProjectId} and deleted_at is null`,
    ],
    [
      'attach_src_pois',
      sql`select * from pois where project_id = ${input.sourceProjectId} and deleted_at is null`,
    ],
    [
      'attach_src_routes',
      sql`select * from routes where project_id = ${input.sourceProjectId} and deleted_at is null`,
    ],
    [
      'attach_src_networks',
      sql`select * from route_networks where project_id = ${input.sourceProjectId}
          and deleted_at is null`,
    ],
    [
      'attach_src_icons',
      sql`select * from project_poi_icons where project_id = ${input.sourceProjectId}
          and deleted_at is null`,
    ],
    [
      'attach_src_links',
      sql`select l.* from poi_type_links l join pois p on p.id = l.poi_id
          where l.project_id = ${input.sourceProjectId} and p.deleted_at is null`,
    ],
  ]
  for (const [table, select] of stage) {
    await run(sql`create temp table ${sql.raw(table)} on commit drop as ${select}`)
  }
  // 源项目行必须存在（平台函数只保证它在清单里；被删掉或没有权限时这里兜底）
  const staged = await tx.execute<Record<string, unknown>>(
    sql`select 1 as ok from attach_src_project`,
  )
  if (!staged.rows[0])
    throw contractError('PROJECT_NOT_FOUND', { projectId: input.sourceProjectId })

  await run(
    sql`create temp table attach_src_texts on commit drop as
        select t.* from poi_texts t join attach_src_pois p on p.id = t.poi_id
        where t.deleted_at is null`,
  )
  await run(
    sql`create temp table attach_src_aliases on commit drop as
        select a.* from poi_aliases a join attach_src_pois p on p.id = a.poi_id
        where a.deleted_at is null`,
  )
  await run(
    sql`create temp table attach_src_playback on commit drop as
        select b.* from poi_playback b join attach_src_pois p on p.id = b.poi_id`,
  )
  await run(
    sql`create temp table attach_src_poi_media on commit drop as
        select m.* from poi_media m join attach_src_pois p on p.id = m.poi_id`,
  )
  await run(
    sql`create temp table attach_src_audio on commit drop as
        select a.* from audio_assets a join attach_src_texts t on t.id = a.poi_text_id
        where a.deleted_at is null`,
  )
  await run(
    sql`create temp table attach_src_nodes on commit drop as
        select n.* from route_nodes n join attach_src_networks w on w.id = n.network_id`,
  )
  await run(
    sql`create temp table attach_src_edges on commit drop as
        select e.* from route_edges e join attach_src_networks w on w.id = e.network_id`,
  )
  // 引用到的资产：底图、指南针、图标、媒体本体与衍生件、讲解音频
  await run(
    sql.raw(`
    create temp table attach_src_assets on commit drop as
    select * from assets where id in (
      select source_asset_id from attach_src_versions
      union select archive_asset_id from attach_src_versions
      union select compass_asset_id from attach_src_spaces
      union select icon_asset_id from attach_src_types
      union select icon_asset_id from attach_src_pois
      union select asset_id from attach_src_media
      union select poster_asset_id from attach_src_media
      union select playback_asset_id from attach_src_media
      union select (v->>'assetId')::uuid from attach_src_media m, jsonb_array_elements(m.variants) v
      union select asset_id from attach_src_audio
      union select asset_id from attach_src_icons
    )
  `),
  )

  // 旧 ID → 新 ID 映射（新 ID 现生成；资产随后按 sha256 去重改写）
  const maps: [string, string][] = [
    ['attach_asset_map', 'attach_src_assets'],
    ['attach_space_map', 'attach_src_spaces'],
    ['attach_version_map', 'attach_src_versions'],
    ['attach_type_map', 'attach_src_types'],
    ['attach_media_map', 'attach_src_media'],
    ['attach_poi_map', 'attach_src_pois'],
    ['attach_text_map', 'attach_src_texts'],
    ['attach_network_map', 'attach_src_networks'],
    ['attach_node_map', 'attach_src_nodes'],
  ]
  for (const [map, src] of maps) {
    await run(
      sql`create temp table ${sql.raw(map)} (old_id uuid primary key, new_id uuid not null default uuidv7()) on commit drop`,
    )
    await run(sql.raw(`insert into ${map} (old_id) select id from ${src}`))
  }

  // ── 目标客户：按新 ID 写入 ────────────────────────────────────────
  await setTenant(input.customerId)

  // 资产：目标客户已有同 sha256 的直接复用，没有的补一行（对象键不变，文件本来就在对象存储里）
  await run(
    sql`update attach_asset_map m set new_id = a.id
        from attach_src_assets s, assets a
        where s.id = m.old_id and a.tenant_id = ${input.customerId} and a.sha256 = s.sha256`,
  )
  await run(
    sql`insert into assets (id, tenant_id, sha256, storage_key, content_type, byte_size, original_name)
        select m.new_id, ${input.customerId}, s.sha256, s.storage_key, s.content_type, s.byte_size,
          s.original_name
        from attach_src_assets s join attach_asset_map m on m.old_id = s.id
        where not exists (
          select 1 from assets a where a.tenant_id = ${input.customerId} and a.sha256 = s.sha256
        )`,
  )
  const assetsCopied = await count(tx, 'attach_asset_map')

  // 项目短码：源短码-2、-3……同客户内不重复
  const taken = await tx
    .select({ code: projects.code })
    .from(projects)
    .where(and(eq(projects.tenantId, input.customerId), isNull(projects.deletedAt)))
  const used = new Set(taken.map((r) => r.code))
  const base = platformRow.code || projectCodeFromName(sourceName)
  let code = base
  for (let n = 2; used.has(code); n += 1) code = suffixedCode(base, n, 32)
  const name = (input.name ?? sourceName).trim() || sourceName

  const project = (
    await tx.execute<{ id: string; code: string; short_name: string | null }>(
      sql`insert into projects
            (tenant_id, name, code, short_name, time_zone, status, kind, address, center, languages,
             region, hidden_device_types, created_by)
          select ${input.customerId}, ${name}, ${code}, short_name, time_zone, 'draft', kind, address,
            center, languages, region, hidden_device_types, ${actor.userId}
          from attach_src_project
          returning id, code, short_name`,
    )
  ).rows[0]
  if (!project) throw contractError('INTERNAL_ERROR')
  const projectId = project.id

  // 空间（父空间在临时映射表里已就绪，一条语句带出父子关系）
  await run(
    sql`insert into spaces
          (id, tenant_id, project_id, parent_id, import_key, kind, name, floor, sort,
           basemap_asset_id, basemap_width, basemap_height, compass_asset_id, georef_top_left,
           georef_bottom_right, north_bearing, entrance_geo, entrance_x, entrance_y, georef)
        select m.new_id, ${input.customerId}, ${projectId}, pm.new_id, s.import_key, s.kind, s.name,
          s.floor, s.sort, am.new_id, s.basemap_width, s.basemap_height, cm.new_id,
          s.georef_top_left, s.georef_bottom_right, s.north_bearing, s.entrance_geo, s.entrance_x,
          s.entrance_y, s.georef
        from attach_src_spaces s
        join attach_space_map m on m.old_id = s.id
        left join attach_space_map pm on pm.old_id = s.parent_id
        left join attach_asset_map am on am.old_id = s.basemap_asset_id
        left join attach_asset_map cm on cm.old_id = s.compass_asset_id`,
  )
  // 底图版本（只搬切好的，瓦片文件是对象存储资源，直接引用）
  await run(
    sql`insert into basemap_versions
          (id, tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width,
           height, max_level, zoom_offset, tile_size, tile_count, status, stage, progress,
           activate_on_ready, created_by, started_at, finished_at)
        select m.new_id, ${input.customerId}, ${projectId}, sm.new_id, v.seq, sa.new_id, aa.new_id,
          v.width, v.height, v.max_level, v.zoom_offset, v.tile_size, v.tile_count, v.status,
          v.stage, v.progress, v.activate_on_ready, ${actor.userId}, v.started_at, v.finished_at
        from attach_src_versions v
        join attach_version_map m on m.old_id = v.id
        join attach_space_map sm on sm.old_id = v.space_id
        left join attach_asset_map sa on sa.old_id = v.source_asset_id
        left join attach_asset_map aa on aa.old_id = v.archive_asset_id`,
  )
  // 空间指向复制后的当前底图版本
  await run(
    sql`update spaces sp set basemap_version_id = vm.new_id
        from attach_src_spaces s
        join attach_space_map sm on sm.old_id = s.id
        join attach_version_map vm on vm.old_id = s.basemap_version_id
        where sp.id = sm.new_id`,
  )

  // 类型（含内置译名与图标）
  await run(
    sql`insert into poi_types (id, tenant_id, project_id, import_key, name, icon_asset_id, sort, icon_key)
        select m.new_id, ${input.customerId}, ${projectId}, t.import_key, t.name, am.new_id, t.sort,
          t.icon_key
        from attach_src_types t
        join attach_type_map m on m.old_id = t.id
        left join attach_asset_map am on am.old_id = t.icon_asset_id`,
  )
  // 项目语种
  await run(
    sql`insert into project_languages
          (tenant_id, project_id, lang, enabled, is_default, sort, fallback_lang, display_name,
           voice_provider, voice, voice_locale, rate, pitch, style, formats, loudness_target)
        select ${input.customerId}, ${projectId}, l.lang, l.enabled, l.is_default, l.sort,
          l.fallback_lang, l.display_name, l.voice_provider, l.voice, l.voice_locale, l.rate,
          l.pitch, l.style, l.formats, l.loudness_target
        from attach_src_languages l`,
  )
  // 媒体库（本体是对象存储资源，只复制元数据与引用）
  await run(
    sql`insert into media_assets
          (id, tenant_id, project_id, kind, asset_id, sha256, title, tags, width, height, duration_ms,
           video_codec, audio_codec, poster_asset_id, variants, needs_hevc, ref_count, created_by,
           transcode_status, transcode_progress, transcode_error, playback_asset_id, derive_status,
           derive_error)
        select m.new_id, ${input.customerId}, ${projectId}, a.kind, am.new_id, a.sha256, a.title,
          a.tags, a.width, a.height, a.duration_ms, a.video_codec, a.audio_codec, pa.new_id,
          '[]'::jsonb, a.needs_hevc, 0, ${actor.userId}, a.transcode_status, a.transcode_progress,
          a.transcode_error, wa.new_id, a.derive_status, a.derive_error
        from attach_src_media a
        join attach_media_map m on m.old_id = a.id
        join attach_asset_map am on am.old_id = a.asset_id
        left join attach_asset_map pa on pa.old_id = a.poster_asset_id
        left join attach_asset_map wa on wa.old_id = a.playback_asset_id`,
  )
  // 点位
  await run(
    sql`insert into pois
          (id, tenant_id, project_id, import_key, space_id, type_id, name, intro, x, y, floor,
           location, geo_source, icon_asset_id, code, aliases, icon_key, display_level, status,
           label_visible, placed, tags, type_unconfirmed, closed_reason, open_hours, blocks)
        select m.new_id, ${input.customerId}, ${projectId}, p.import_key, sm.new_id, tm.new_id,
          p.name, p.intro, p.x, p.y, p.floor, p.location, p.geo_source, im.new_id, p.code,
          p.aliases, p.icon_key, p.display_level, p.status, p.label_visible, p.placed, p.tags,
          p.type_unconfirmed, p.closed_reason, p.open_hours, p.blocks
        from attach_src_pois p
        join attach_poi_map m on m.old_id = p.id
        join attach_space_map sm on sm.old_id = p.space_id
        left join attach_type_map tm on tm.old_id = p.type_id
        left join attach_asset_map im on im.old_id = p.icon_asset_id`,
  )
  // 讲解内容、音频、别名、播放设置、点位媒体
  await run(
    sql`insert into poi_texts
          (id, tenant_id, project_id, poi_id, lang, title, summary, body, script, status, source,
           source_ref, detected_lang, detect_confidence, content_hash, script_hash, revision,
           created_by, updated_by)
        select m.new_id, ${input.customerId}, ${projectId}, pm.new_id, t.lang, t.title, t.summary,
          t.body, t.script, t.status, t.source, t.source_ref, t.detected_lang, t.detect_confidence,
          t.content_hash, t.script_hash, t.revision, ${actor.userId}, ${actor.userId}
        from attach_src_texts t
        join attach_text_map m on m.old_id = t.id
        join attach_poi_map pm on pm.old_id = t.poi_id`,
  )
  await run(
    sql`insert into audio_assets
          (tenant_id, project_id, poi_text_id, lang, origin, provider, voice, voice_locale, rate,
           pitch, style, lexicon_hash, ssml_hash, synth_hash, format, asset_id, duration_ms,
           loudness_lufs, true_peak_db, peaks, status, is_current, locked, error_key)
        select ${input.customerId}, ${projectId}, tm.new_id, a.lang, a.origin, a.provider, a.voice,
          a.voice_locale, a.rate, a.pitch, a.style, a.lexicon_hash, a.ssml_hash, a.synth_hash,
          a.format, am.new_id, a.duration_ms, a.loudness_lufs, a.true_peak_db, a.peaks, a.status,
          a.is_current, a.locked, a.error_key
        from attach_src_audio a
        join attach_text_map tm on tm.old_id = a.poi_text_id
        left join attach_asset_map am on am.old_id = a.asset_id`,
  )
  await run(
    sql`insert into poi_aliases (tenant_id, project_id, poi_id, lang, alias, alias_norm)
        select ${input.customerId}, ${projectId}, pm.new_id, a.lang, a.alias, a.alias_norm
        from attach_src_aliases a join attach_poi_map pm on pm.old_id = a.poi_id`,
  )
  await run(
    sql`insert into poi_playback
          (tenant_id, project_id, poi_id, advance, image_ms, narration, updated_by)
        select ${input.customerId}, ${projectId}, pm.new_id, b.advance, b.image_ms, b.narration,
          ${actor.userId}
        from attach_src_playback b join attach_poi_map pm on pm.old_id = b.poi_id`,
  )
  await run(
    sql`insert into poi_media
          (tenant_id, project_id, poi_id, media_id, role, sort, caption, dwell_ms, video_end, muted)
        select ${input.customerId}, ${projectId}, pm.new_id, mm.new_id, x.role, x.sort, x.caption,
          x.dwell_ms, x.video_end, x.muted
        from attach_src_poi_media x
        join attach_poi_map pm on pm.old_id = x.poi_id
        join attach_media_map mm on mm.old_id = x.media_id`,
  )
  await run(
    sql`update media_assets ma set ref_count = (
          select count(*) from poi_media m where m.media_id = ma.id
        ) where ma.project_id = ${projectId}`,
  )
  // 路线折线、路网
  await run(
    sql`insert into routes (id, tenant_id, project_id, import_key, space_id, kind, name, points, length_px)
        select uuidv7(), ${input.customerId}, ${projectId}, r.import_key, sm.new_id, r.kind, r.name,
          r.points, r.length_px
        from attach_src_routes r join attach_space_map sm on sm.old_id = r.space_id`,
  )
  await run(
    sql`insert into route_networks
          (id, tenant_id, project_id, space_id, meters_per_pixel, walk_speed, accessible_speed,
           stairs_penalty, node_count, edge_count, saved_by)
        select m.new_id, ${input.customerId}, ${projectId}, sm.new_id, w.meters_per_pixel,
          w.walk_speed, w.accessible_speed, w.stairs_penalty, w.node_count, w.edge_count,
          ${actor.userId}
        from attach_src_networks w
        join attach_network_map m on m.old_id = w.id
        join attach_space_map sm on sm.old_id = w.space_id`,
  )
  await run(
    sql`insert into route_nodes (id, tenant_id, network_id, x, y, lng, lat, poi_id, slot_id)
        select m.new_id, ${input.customerId}, nm.new_id, n.x, n.y, n.lng, n.lat, pm.new_id, null
        from attach_src_nodes n
        join attach_node_map m on m.old_id = n.id
        join attach_network_map nm on nm.old_id = n.network_id
        left join attach_poi_map pm on pm.old_id = n.poi_id`,
  )
  await run(
    sql`insert into route_edges
          (id, tenant_id, network_id, from_node, to_node, kind, accessible, oneway, length_px,
           length_m, open_from, open_to)
        select uuidv7(), ${input.customerId}, nm.new_id, fm.new_id, tm2.new_id, e.kind,
          e.accessible, e.oneway, e.length_px, e.length_m, e.open_from, e.open_to
        from attach_src_edges e
        join attach_network_map nm on nm.old_id = e.network_id
        join attach_node_map fm on fm.old_id = e.from_node
        join attach_node_map tm2 on tm2.old_id = e.to_node`,
  )
  // 项目自定义图标
  await run(
    sql`insert into project_poi_icons
          (tenant_id, project_id, icon_key, name, asset_id, format, file_name, updated_by)
        select ${input.customerId}, ${projectId}, i.icon_key, i.name, am.new_id, i.format,
          i.file_name, ${actor.userId}
        from attach_src_icons i join attach_asset_map am on am.old_id = i.asset_id`,
  )
  // 多分类（0050）：链接表跟着点位与分类的映射一起搬；没有链接的旧数据按 type_id 补齐
  await run(
    sql`insert into poi_type_links (tenant_id, project_id, poi_id, type_id, sort)
        select ${input.customerId}, ${projectId}, pm.new_id, tm.new_id, l.sort
        from attach_src_links l
        join attach_poi_map pm on pm.old_id = l.poi_id
        join attach_type_map tm on tm.old_id = l.type_id`,
  )
  await run(
    sql`insert into poi_type_links (tenant_id, project_id, poi_id, type_id, sort)
        select ${input.customerId}, ${projectId}, pm.new_id, tm.new_id, 0
        from attach_src_pois p
        join attach_poi_map pm on pm.old_id = p.id
        join attach_type_map tm on tm.old_id = p.type_id
        where p.type_id is not null
        on conflict (poi_id, type_id) do nothing`,
  )

  // ── jsonb 里的媒体 ID 重映射（blocks / variants）：逐条在 JS 里换 ──────
  const mediaMap = new Map(
    (
      await tx.execute<{ old_id: string; new_id: string }>(
        sql`select old_id, new_id from attach_media_map`,
      )
    ).rows.map((r) => [r.old_id, r.new_id]),
  )
  if (mediaMap.size) {
    const blocks = (
      await tx.execute<{
        new_id: string
        blocks: { kind: string; mediaId?: string; mediaIds?: string[] }[] | null
      }>(
        sql`select m.new_id, p.blocks
            from attach_src_pois p join attach_poi_map m on m.old_id = p.id
            where p.blocks is not null`,
      )
    ).rows
    for (const row of blocks) {
      const next = (row.blocks ?? [])
        .map((b) => {
          const mediaId = b.mediaId ? mediaMap.get(b.mediaId) : undefined
          if (b.mediaId && !mediaId) return null
          const mediaIds = b.mediaIds?.map((id) => mediaMap.get(id)).filter(Boolean) as
            | string[]
            | undefined
          if (b.mediaIds?.length && !mediaIds?.length) return null
          return {
            kind: b.kind,
            ...(mediaId ? { mediaId } : {}),
            ...(mediaIds?.length ? { mediaIds } : {}),
          }
        })
        .filter(Boolean)
      await run(
        sql`update pois set blocks = ${JSON.stringify(next)}::jsonb where id = ${row.new_id}`,
      )
    }
    const variants = (
      await tx.execute<{
        new_id: string
        variants: {
          format: string
          width: number
          height: number
          assetId: string
          byteSize: number
        }[]
      }>(
        sql`select m.new_id, a.variants
            from attach_src_media a join attach_media_map m on m.old_id = a.id
            where jsonb_array_length(a.variants) > 0`,
      )
    ).rows
    const assetMap = new Map(
      (
        await tx.execute<{ old_id: string; new_id: string }>(
          sql`select old_id, new_id from attach_asset_map`,
        )
      ).rows.map((r) => [r.old_id, r.new_id]),
    )
    for (const row of variants) {
      const next = row.variants
        .map((v) => ({ ...v, assetId: assetMap.get(v.assetId) ?? v.assetId }))
        .filter((v) => v.assetId)
      await run(
        sql`update media_assets set variants = ${JSON.stringify(next)}::jsonb where id = ${row.new_id}`,
      )
    }
  }

  await appendToOutbox(tx, [
    buildEvent('project.project.created', {
      tenantId: input.customerId,
      traceId: actor.traceId,
      payload: { projectId, name },
    }),
  ])

  return {
    projectId,
    name,
    code: project.code,
    shortName: project.short_name,
    counts: {
      spaces: await count(tx, 'attach_src_spaces'),
      pois: await count(tx, 'attach_src_pois'),
      types: await count(tx, 'attach_src_types'),
      media: await count(tx, 'attach_src_media'),
      texts: await count(tx, 'attach_src_texts'),
      audio: await count(tx, 'attach_src_audio'),
      routes: await count(tx, 'attach_src_routes'),
      networks: await count(tx, 'attach_src_networks'),
      assets: assetsCopied,
    },
  }
}
