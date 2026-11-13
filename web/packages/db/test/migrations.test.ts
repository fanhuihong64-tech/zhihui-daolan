import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadMigrations, type Migration, Migrator } from '../src/migrator.ts'
import { checkRollback, RollbackCheckError } from '../src/rollback-check.ts'
import { testAdminUrl } from '../src/testing.ts'
import { dbAvailable, openTestDatabase } from './helpers.ts'

describe('迁移文件', () => {
  it('每条迁移都有非空的回退脚本，顺序与 journal 一致', async () => {
    const migrations = await loadMigrations()
    expect(migrations.map((m) => m.tag)).toEqual([
      '0000_extensions_and_roles',
      '0001_core_tables',
      '0002_spaces_pois_devices',
      '0003_identity_and_audit',
      '0004_notifications',
      '0005_device_core',
      '0006_space_editing',
      '0007_route_network',
      '0008_i18n_media_voice',
      '0009_release_sync',
      '0010_knowledge',
      '0011_takeaway',
      '0012_customize',
      '0014_live_translation',
      '0015_platform_console',
      '0016_poi_content',
      '0017_poi_media',
      '0018_brand_standby',
      '0021_schedule_notices',
      '0022_assist_call',
      '0023_insight',
      '0024_platform_templates_in_customize',
      '0025_poi_simplification',
      '0026_preset_poi_types_backfill',
      '0027_import_resolution_merge',
      '0028_poi_orphan_children_cleanup',
      '0029_device_desired_config',
      '0030_device_list_index',
      '0031_rollout_target_retry_count',
      '0032_device_credential_tombstones',
      '0033_tombstone_purge_grant',
      '0034_route_recompute_runs',
      '0035_system_health_checks',
    ])
    for (const migration of migrations) {
      expect(migration.down.trim().length).toBeGreaterThan(0)
      expect(migration.checksum).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('缺少回退脚本直接报错', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zj-mig-'))
    await mkdir(join(dir, 'meta'))
    await writeFile(
      join(dir, 'meta', '_journal.json'),
      JSON.stringify({ entries: [{ idx: 0, tag: '0000_x' }] }),
    )
    await writeFile(join(dir, '0000_x.sql'), 'select 1;')
    await expect(loadMigrations(`${dir}/`)).rejects.toThrow(/缺少回退脚本/)
  })
})

describe.skipIf(!dbAvailable)(
  '迁移执行与可回滚检查（需要 PostgreSQL 18 + PostGIS + pgvector）',
  () => {
    let ctx: Awaited<ReturnType<typeof openTestDatabase>>
    let admin: pg.Client

    // 2 核小机器、全仓测试并行时，建临时库 + 跑全部迁移可能超过默认 10 秒
    beforeAll(async () => {
      ctx = await openTestDatabase()
      admin = new pg.Client({ connectionString: ctx.database.adminUrl })
      await admin.connect()
    }, 120_000)
    afterAll(async () => {
      await admin?.end()
      await ctx?.close()
    })

    it('PostGIS 与 pgvector 可用，uuidv7() 为 PG 18 内置', async () => {
      const { rows } = await admin.query(
        `select postgis_lib_version() as postgis, '[1,2,3]'::vector(3) <-> '[1,2,4]'::vector(3) as distance,
              uuid_extract_version(uuidv7()) as v`,
      )
      expect(rows[0].postgis).toMatch(/^3\./)
      expect(rows[0].distance).toBe(1)
      expect(rows[0].v).toBe(7)
    })

    it('status / down / up：回退后表消失，再升级后恢复', async () => {
      const migrator = new Migrator(admin, await loadMigrations())
      expect((await migrator.status()).every((row) => row.applied && !row.modified)).toBe(true)
      expect(await migrator.down()).toEqual(['0035_system_health_checks'])
      expect(await migrator.down()).toEqual(['0034_route_recompute_runs'])
      expect(await migrator.down()).toEqual(['0033_tombstone_purge_grant'])
      expect(await migrator.down()).toEqual(['0032_device_credential_tombstones'])
      expect(await migrator.down()).toEqual(['0031_rollout_target_retry_count'])
      expect(await migrator.down()).toEqual(['0030_device_list_index'])
      expect(await migrator.down()).toEqual(['0029_device_desired_config'])
      expect(await migrator.down()).toEqual(['0028_poi_orphan_children_cleanup'])
      expect(await migrator.down()).toEqual(['0027_import_resolution_merge'])
      expect(await migrator.down()).toEqual(['0026_preset_poi_types_backfill'])
      expect(await migrator.down()).toEqual(['0025_poi_simplification'])
      expect(
        (
          await admin.query(
            `select count(*)::int as c from information_schema.columns where table_name = 'pois' and column_name = 'tags'`,
          )
        ).rows[0].c,
      ).toBe(0)
      expect(await migrator.down()).toEqual(['0024_platform_templates_in_customize'])
      expect(
        (
          await admin.query(
            `select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'terminal_customizations_template_check'`,
          )
        ).rows[0].def,
      ).toContain('map-dark')
      expect(await migrator.up()).toEqual([
        '0024_platform_templates_in_customize',
        '0025_poi_simplification',
        '0026_preset_poi_types_backfill',
        '0027_import_resolution_merge',
        '0028_poi_orphan_children_cleanup',
        '0029_device_desired_config',
        '0030_device_list_index',
        '0031_rollout_target_retry_count',
        '0032_device_credential_tombstones',
        '0033_tombstone_purge_grant',
        '0034_route_recompute_runs',
        '0035_system_health_checks',
      ])
      expect(await migrator.down()).toEqual(['0035_system_health_checks'])
      expect(await migrator.down()).toEqual(['0034_route_recompute_runs'])
      expect(await migrator.down()).toEqual(['0033_tombstone_purge_grant'])
      expect(await migrator.down()).toEqual(['0032_device_credential_tombstones'])
      expect(await migrator.down()).toEqual(['0031_rollout_target_retry_count'])
      expect(await migrator.down()).toEqual(['0030_device_list_index'])
      expect(await migrator.down()).toEqual(['0029_device_desired_config'])
      expect(await migrator.down()).toEqual(['0028_poi_orphan_children_cleanup'])
      expect(await migrator.down()).toEqual(['0027_import_resolution_merge'])
      expect(await migrator.down()).toEqual(['0026_preset_poi_types_backfill'])
      expect(await migrator.down()).toEqual(['0025_poi_simplification'])
      expect(await migrator.down()).toEqual(['0024_platform_templates_in_customize'])
      expect(await migrator.down()).toEqual(['0023_insight'])
      expect((await admin.query(`select to_regclass('insight_events') as t`)).rows[0].t).toBeNull()
      expect(await migrator.up()).toEqual([
        '0023_insight',
        '0024_platform_templates_in_customize',
        '0025_poi_simplification',
        '0026_preset_poi_types_backfill',
        '0027_import_resolution_merge',
        '0028_poi_orphan_children_cleanup',
        '0029_device_desired_config',
        '0030_device_list_index',
        '0031_rollout_target_retry_count',
        '0032_device_credential_tombstones',
        '0033_tombstone_purge_grant',
        '0034_route_recompute_runs',
        '0035_system_health_checks',
      ])
      expect(await migrator.down()).toEqual(['0035_system_health_checks'])
      expect(await migrator.down()).toEqual(['0034_route_recompute_runs'])
      expect(await migrator.down()).toEqual(['0033_tombstone_purge_grant'])
      expect(await migrator.down()).toEqual(['0032_device_credential_tombstones'])
      expect(await migrator.down()).toEqual(['0031_rollout_target_retry_count'])
      expect(await migrator.down()).toEqual(['0030_device_list_index'])
      expect(await migrator.down()).toEqual(['0029_device_desired_config'])
      expect(await migrator.down()).toEqual(['0028_poi_orphan_children_cleanup'])
      expect(await migrator.down()).toEqual(['0027_import_resolution_merge'])
      expect(await migrator.down()).toEqual(['0026_preset_poi_types_backfill'])
      expect(await migrator.down()).toEqual(['0025_poi_simplification'])
      expect(await migrator.down()).toEqual(['0024_platform_templates_in_customize'])
      expect(await migrator.down()).toEqual(['0023_insight'])
      expect(await migrator.down()).toEqual(['0022_assist_call'])
      expect((await admin.query(`select to_regclass('assist_requests') as t`)).rows[0].t).toBeNull()
      expect(await migrator.up()).toEqual([
        '0022_assist_call',
        '0023_insight',
        '0024_platform_templates_in_customize',
        '0025_poi_simplification',
        '0026_preset_poi_types_backfill',
        '0027_import_resolution_merge',
        '0028_poi_orphan_children_cleanup',
        '0029_device_desired_config',
        '0030_device_list_index',
        '0031_rollout_target_retry_count',
        '0032_device_credential_tombstones',
        '0033_tombstone_purge_grant',
        '0034_route_recompute_runs',
        '0035_system_health_checks',
      ])
      expect(await migrator.down()).toEqual(['0035_system_health_checks'])
      expect(await migrator.down()).toEqual(['0034_route_recompute_runs'])
      expect(await migrator.down()).toEqual(['0033_tombstone_purge_grant'])
      expect(await migrator.down()).toEqual(['0032_device_credential_tombstones'])
      expect(await migrator.down()).toEqual(['0031_rollout_target_retry_count'])
      expect(await migrator.down()).toEqual(['0030_device_list_index'])
      expect(await migrator.down()).toEqual(['0029_device_desired_config'])
      expect(await migrator.down()).toEqual(['0028_poi_orphan_children_cleanup'])
      expect(await migrator.down()).toEqual(['0027_import_resolution_merge'])
      expect(await migrator.down()).toEqual(['0026_preset_poi_types_backfill'])
      expect(await migrator.down()).toEqual(['0025_poi_simplification'])
      expect(await migrator.down()).toEqual(['0024_platform_templates_in_customize'])
      expect(await migrator.down()).toEqual(['0023_insight'])
      expect(await migrator.down()).toEqual(['0022_assist_call'])
      expect(await migrator.down()).toEqual(['0021_schedule_notices'])
      expect((await admin.query(`select to_regclass('notices') as t`)).rows[0].t).toBeNull()
      expect(await migrator.up()).toEqual([
        '0021_schedule_notices',
        '0022_assist_call',
        '0023_insight',
        '0024_platform_templates_in_customize',
        '0025_poi_simplification',
        '0026_preset_poi_types_backfill',
        '0027_import_resolution_merge',
        '0028_poi_orphan_children_cleanup',
        '0029_device_desired_config',
        '0030_device_list_index',
        '0031_rollout_target_retry_count',
        '0032_device_credential_tombstones',
        '0033_tombstone_purge_grant',
        '0034_route_recompute_runs',
        '0035_system_health_checks',
      ])
      expect(await migrator.down()).toEqual(['0035_system_health_checks'])
      expect(await migrator.down()).toEqual(['0034_route_recompute_runs'])
      expect(await migrator.down()).toEqual(['0033_tombstone_purge_grant'])
      expect(await migrator.down()).toEqual(['0032_device_credential_tombstones'])
      expect(await migrator.down()).toEqual(['0031_rollout_target_retry_count'])
      expect(await migrator.down()).toEqual(['0030_device_list_index'])
      expect(await migrator.down()).toEqual(['0029_device_desired_config'])
      expect(await migrator.down()).toEqual(['0028_poi_orphan_children_cleanup'])
      expect(await migrator.down()).toEqual(['0027_import_resolution_merge'])
      expect(await migrator.down()).toEqual(['0026_preset_poi_types_backfill'])
      expect(await migrator.down()).toEqual(['0025_poi_simplification'])
      expect(await migrator.down()).toEqual(['0024_platform_templates_in_customize'])
      expect(await migrator.down()).toEqual(['0023_insight'])
      expect(await migrator.down()).toEqual(['0022_assist_call'])
      expect(await migrator.down()).toEqual(['0021_schedule_notices'])
      expect(await migrator.down()).toEqual(['0018_brand_standby'])
      expect((await admin.query(`select to_regclass('project_brands') as t`)).rows[0].t).toBeNull()
      expect(await migrator.up()).toEqual([
        '0018_brand_standby',
        '0021_schedule_notices',
        '0022_assist_call',
        '0023_insight',
        '0024_platform_templates_in_customize',
        '0025_poi_simplification',
        '0026_preset_poi_types_backfill',
        '0027_import_resolution_merge',
        '0028_poi_orphan_children_cleanup',
        '0029_device_desired_config',
        '0030_device_list_index',
        '0031_rollout_target_retry_count',
        '0032_device_credential_tombstones',
        '0033_tombstone_purge_grant',
        '0034_route_recompute_runs',
        '0035_system_health_checks',
      ])
      expect(await migrator.down()).toEqual(['0035_system_health_checks'])
      expect(await migrator.down()).toEqual(['0034_route_recompute_runs'])
      expect(await migrator.down()).toEqual(['0033_tombstone_purge_grant'])
      expect(await migrator.down()).toEqual(['0032_device_credential_tombstones'])
      expect(await migrator.down()).toEqual(['0031_rollout_target_retry_count'])
      expect(await migrator.down()).toEqual(['0030_device_list_index'])
      expect(await migrator.down()).toEqual(['0029_device_desired_config'])
      expect(await migrator.down()).toEqual(['0028_poi_orphan_children_cleanup'])
      expect(await migrator.down()).toEqual(['0027_import_resolution_merge'])
      expect(await migrator.down()).toEqual(['0026_preset_poi_types_backfill'])
      expect(await migrator.down()).toEqual(['0025_poi_simplification'])
      expect(await migrator.down()).toEqual(['0024_platform_templates_in_customize'])
      expect(await migrator.down()).toEqual(['0023_insight'])
      expect(await migrator.down()).toEqual(['0022_assist_call'])
      expect(await migrator.down()).toEqual(['0021_schedule_notices'])
      expect(await migrator.down()).toEqual(['0018_brand_standby'])
      expect(await migrator.down()).toEqual(['0017_poi_media'])
      expect((await admin.query(`select to_regclass('poi_playback') as t`)).rows[0].t).toBeNull()
      expect(await migrator.down()).toEqual(['0016_poi_content'])
      expect(
        (await admin.query(`select to_regclass('project_poi_icons') as t`)).rows[0].t,
      ).toBeNull()
      expect(await migrator.down()).toEqual(['0015_platform_console'])
      expect((await admin.query(`select to_regclass('device_types') as t`)).rows[0].t).toBeNull()
      expect(await migrator.down()).toEqual(['0014_live_translation'])
      expect((await admin.query(`select to_regclass('phrase_texts') as t`)).rows[0].t).toBeNull()
      expect(await migrator.up()).toEqual([
        '0014_live_translation',
        '0015_platform_console',
        '0016_poi_content',
        '0017_poi_media',
        '0018_brand_standby',
        '0021_schedule_notices',
        '0022_assist_call',
        '0023_insight',
        '0024_platform_templates_in_customize',
        '0025_poi_simplification',
        '0026_preset_poi_types_backfill',
        '0027_import_resolution_merge',
        '0028_poi_orphan_children_cleanup',
        '0029_device_desired_config',
        '0030_device_list_index',
        '0031_rollout_target_retry_count',
        '0032_device_credential_tombstones',
        '0033_tombstone_purge_grant',
        '0034_route_recompute_runs',
        '0035_system_health_checks',
      ])
      expect((await admin.query(`select to_regclass('notices') as t`)).rows[0].t).toBe('notices')
      expect((await admin.query(`select to_regclass('assist_requests') as t`)).rows[0].t).toBe(
        'assist_requests',
      )
      expect((await admin.query(`select to_regclass('insight_events') as t`)).rows[0].t).toBe(
        'insight_events',
      )
      expect((await admin.query(`select to_regclass('phrase_texts') as t`)).rows[0].t).toBe(
        'phrase_texts',
      )
      expect((await admin.query(`select to_regclass('device_types') as t`)).rows[0].t).toBe(
        'device_types',
      )
      expect((await admin.query(`select to_regclass('poi_playback') as t`)).rows[0].t).toBe(
        'poi_playback',
      )
      expect(await migrator.up()).toEqual([])
    })

    it('0026 补种：存量项目补齐 13 个预置类型，同名不覆盖、重复执行不重种（R17）', async () => {
      const tenantId = '019a5d00-0000-7000-8000-0000000000e1'
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        tenantId,
        '补种测试',
        'backfill-test',
      ])
      const projectId = (
        await admin.query<{ id: string }>(
          `insert into projects (tenant_id, name, code) values ($1, '存量项目', 'OLD-1') returning id`,
          [tenantId],
        )
      ).rows[0]?.id as string
      // 已有同名类型（管理员改过图标）：补种不许覆盖
      await admin.query(
        `insert into poi_types (tenant_id, project_id, name, icon_key, sort) values ($1, $2, '{"zh":"景点"}', 'ic_custom_keep', 10)`,
        [tenantId, projectId],
      )
      const mig = (await loadMigrations()).find((m) => m.tag === '0026_preset_poi_types_backfill')
      if (!mig) throw new Error('找不到 0026 迁移')
      await admin.query(mig.up)
      const count = async () =>
        (
          await admin.query<{ n: number }>(
            `select count(*)::int as n from poi_types where project_id = $1 and deleted_at is null`,
            [projectId],
          )
        ).rows[0]?.n
      expect(await count()).toBe(13)
      const kept = await admin.query<{ icon_key: string }>(
        `select icon_key from poi_types where project_id = $1 and name ->> 'zh' = '景点'`,
        [projectId],
      )
      expect(kept.rows).toHaveLength(1)
      expect(kept.rows[0]?.icon_key).toBe('ic_custom_keep')
      await admin.query(mig.up)
      expect(await count()).toBe(13)
    })

    it('0028 孤儿清理：已删点位的活文本/别名一次性软删，down 只按标记时间戳恢复（C08）', async () => {
      const tenantId = '019a5d00-0000-7000-8000-0000000000e3'
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        tenantId,
        '孤儿清理测试',
        'orphan-cleanup-test',
      ])
      const projectId = (
        await admin.query<{ id: string }>(
          `insert into projects (tenant_id, name, code) values ($1, '孤儿项目', 'ORF-1') returning id`,
          [tenantId],
        )
      ).rows[0]?.id as string
      const spaceId = (
        await admin.query<{ id: string }>(
          `insert into spaces (tenant_id, project_id, name) values ($1, $2, '{"zh":"主园区"}') returning id`,
          [tenantId, projectId],
        )
      ).rows[0]?.id as string
      const mkPoi = async (name: string, deleted: boolean) =>
        (
          await admin.query<{ id: string }>(
            `insert into pois (tenant_id, project_id, space_id, name, x, y, deleted_at)
             values ($1, $2, $3, $4, 1, 1, $5) returning id`,
            [
              tenantId,
              projectId,
              spaceId,
              JSON.stringify({ zh: name }),
              deleted ? new Date() : null,
            ],
          )
        ).rows[0]?.id as string
      const deadPoi = await mkPoi('已删点位', true)
      const livePoi = await mkPoi('活点位', false)
      const mkText = async (poiId: string, deletedAt: Date | null) =>
        (
          await admin.query<{ id: string }>(
            `insert into poi_texts (tenant_id, project_id, poi_id, lang, title, content_hash, script_hash, deleted_at)
             values ($1, $2, $3, 'zh-Hans', '标题', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', $4) returning id`,
            [tenantId, projectId, poiId, deletedAt],
          )
        ).rows[0]?.id as string
      const mkAlias = async (poiId: string, alias: string) =>
        (
          await admin.query<{ id: string }>(
            `insert into poi_aliases (tenant_id, project_id, poi_id, alias, alias_norm)
             values ($1, $2, $3, $4, $4) returning id`,
            [tenantId, projectId, poiId, alias],
          )
        ).rows[0]?.id as string
      const orphanText = await mkText(deadPoi, null)
      const orphanAlias = await mkAlias(deadPoi, '孤儿别名')
      const liveText = await mkText(livePoi, null)
      const liveAlias = await mkAlias(livePoi, '活别名')
      const preDeletedText = await mkText(deadPoi, new Date('2026-01-01T00:00:00Z'))
      const mig = (await loadMigrations()).find((m) => m.tag === '0028_poi_orphan_children_cleanup')
      if (!mig) throw new Error('找不到 0028 迁移')
      const deletedAt = async (table: string, id: string) =>
        (
          await admin.query<{ d: Date | null }>(
            `select deleted_at as d from ${table} where id = $1`,
            [id],
          )
        ).rows[0]?.d
      const SENTINEL = '2026-11-10 13:00:00.123456+08'
      await admin.query(mig.up)
      expect((await deletedAt('poi_texts', orphanText))?.toISOString()).toBe(
        new Date(SENTINEL).toISOString(),
      )
      expect((await deletedAt('poi_aliases', orphanAlias))?.toISOString()).toBe(
        new Date(SENTINEL).toISOString(),
      )
      expect(await deletedAt('poi_texts', liveText)).toBeNull()
      expect(await deletedAt('poi_aliases', liveAlias)).toBeNull()
      // 此前已单独软删的文本不被本迁移触碰
      expect((await deletedAt('poi_texts', preDeletedText))?.toISOString()).toBe(
        new Date('2026-01-01T00:00:00Z').toISOString(),
      )
      await admin.query(mig.down)
      expect(await deletedAt('poi_texts', orphanText)).toBeNull()
      expect(await deletedAt('poi_aliases', orphanAlias)).toBeNull()
      expect((await deletedAt('poi_texts', preDeletedText))?.toISOString()).toBe(
        new Date('2026-01-01T00:00:00Z').toISOString(),
      )
    })

    it('0025 回退：有临时关闭点位时 down 成功并转 hidden，再 up 恢复结构（R19）', async () => {
      const tenantId = '019a5d00-0000-7000-8000-0000000000e2'
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        tenantId,
        '回退测试',
        'rollback-closed-test',
      ])
      const projectId = (
        await admin.query<{ id: string }>(
          `insert into projects (tenant_id, name, code) values ($1, '关闭回退项目', 'RB-1') returning id`,
          [tenantId],
        )
      ).rows[0]?.id as string
      const spaceId = (
        await admin.query<{ id: string }>(
          `insert into spaces (tenant_id, project_id, name) values ($1, $2, '{"zh":"主园区"}') returning id`,
          [tenantId, projectId],
        )
      ).rows[0]?.id as string
      const poiId = (
        await admin.query<{ id: string }>(
          `insert into pois (tenant_id, project_id, space_id, name, x, y, status)
           values ($1, $2, $3, '{"zh":"检修点位"}', 10, 10, 'closed') returning id`,
          [tenantId, projectId, spaceId],
        )
      ).rows[0]?.id as string
      const migrator = new Migrator(admin, await loadMigrations())
      expect(await migrator.down()).toEqual(['0035_system_health_checks'])
      expect(await migrator.down()).toEqual(['0034_route_recompute_runs'])
      expect(await migrator.down()).toEqual(['0033_tombstone_purge_grant'])
      expect(await migrator.down()).toEqual(['0032_device_credential_tombstones'])
      expect(await migrator.down()).toEqual(['0031_rollout_target_retry_count'])
      expect(await migrator.down()).toEqual(['0030_device_list_index'])
      expect(await migrator.down()).toEqual(['0029_device_desired_config'])
      expect(await migrator.down()).toEqual(['0028_poi_orphan_children_cleanup'])
      expect(await migrator.down()).toEqual(['0027_import_resolution_merge'])
      expect(await migrator.down()).toEqual(['0026_preset_poi_types_backfill'])
      expect(await migrator.down()).toEqual(['0025_poi_simplification'])
      const after = await admin.query<{ status: string }>('select status from pois where id = $1', [
        poiId,
      ])
      expect(after.rows[0]?.status).toBe('hidden')
      expect(await migrator.up()).toEqual([
        '0025_poi_simplification',
        '0026_preset_poi_types_backfill',
        '0027_import_resolution_merge',
        '0028_poi_orphan_children_cleanup',
        '0029_device_desired_config',
        '0030_device_list_index',
        '0031_rollout_target_retry_count',
        '0032_device_credential_tombstones',
        '0033_tombstone_purge_grant',
        '0034_route_recompute_runs',
        '0035_system_health_checks',
      ])
    })

    it('已执行的迁移被改动：拒绝继续', async () => {
      const migrations = await loadMigrations()
      const tampered: Migration[] = migrations.map((m, i) =>
        i === 1 ? { ...m, checksum: 'f'.repeat(64) } : m,
      )
      await expect(new Migrator(admin, tampered).up()).rejects.toThrow(/被修改过/)
    })

    it('"升级 → 回退 → 再升级"检查通过', async () => {
      const result = await checkRollback({ adminUrl: testAdminUrl() as string })
      // 与 journal 一致（新增迁移不用再改这里）
      expect(result.migrations).toHaveLength((await loadMigrations()).length)
    }, 60_000)

    it('回退脚本漏删对象时，检查能发现', async () => {
      const migrations = await loadMigrations()
      const broken: Migration[] = [
        ...migrations,
        {
          tag: '0002_broken',
          up: 'create table leftover (id int); create index leftover_idx on leftover (id);',
          down: 'drop index leftover_idx;', // 漏了 drop table
          checksum: '0'.repeat(64),
          transactional: true,
        },
      ]
      const error = await checkRollback({
        adminUrl: testAdminUrl() as string,
        migrations: broken,
      }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(RollbackCheckError)
      expect((error as RollbackCheckError).diff.join('\n')).toContain('leftover')
    }, 60_000)
  },
)
