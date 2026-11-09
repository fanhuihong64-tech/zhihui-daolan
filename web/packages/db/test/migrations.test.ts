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

    beforeAll(async () => {
      ctx = await openTestDatabase()
      admin = new pg.Client({ connectionString: ctx.database.adminUrl })
      await admin.connect()
    })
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
      ])
      expect(await migrator.down()).toEqual(['0025_poi_simplification'])
      expect(await migrator.down()).toEqual(['0024_platform_templates_in_customize'])
      expect(await migrator.down()).toEqual(['0023_insight'])
      expect((await admin.query(`select to_regclass('insight_events') as t`)).rows[0].t).toBeNull()
      expect(await migrator.up()).toEqual([
        '0023_insight',
        '0024_platform_templates_in_customize',
        '0025_poi_simplification',
      ])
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
      ])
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
      ])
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
      ])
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
