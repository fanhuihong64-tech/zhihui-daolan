import type pg from 'pg'
import { MIGRATIONS_TABLE } from './migrator.ts'

/**
 * 数据库结构快照：迁移产生的全部对象（表、列、约束、索引、RLS 策略、触发器、函数、授权、扩展、schema）。
 * 扩展自带的对象（PostGIS 的几百个函数、spatial_ref_sys 表等）只记扩展名与版本，不逐个展开。
 * 用于"升级 → 回退 → 再升级"检查：回退后必须与升级前完全一致，再升级后必须与第一次升级后完全一致。
 */
export type SchemaSnapshot = Record<string, string[]>

const NOT_EXTENSION_MEMBER = (oid: string) =>
  `not exists (select 1 from pg_depend d where d.objid = ${oid} and d.deptype = 'e')`

const USER_SCHEMAS = `n.nspname not like 'pg\\_%' and n.nspname <> 'information_schema'`

const QUERIES: Record<string, string> = {
  extensions: `select extname || ' ' || extversion as v from pg_extension where extname <> 'plpgsql'`,
  schemas: `select n.nspname || ' owner=' || pg_get_userbyid(n.nspowner) || ' acl=' || coalesce(n.nspacl::text, '') as v
    from pg_namespace n where ${USER_SCHEMAS} and n.nspname <> 'public'`,
  publicSchemaAcl: `select coalesce(nspacl::text, '') as v from pg_namespace where nspname = 'public'`,
  relations: `select n.nspname || '.' || c.relname || ' kind=' || c.relkind::text || ' rls=' || c.relrowsecurity::text
      || ' force=' || c.relforcerowsecurity::text || ' acl=' || coalesce(c.relacl::text, '') as v
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where ${USER_SCHEMAS} and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and c.relname <> '${MIGRATIONS_TABLE}' and ${NOT_EXTENSION_MEMBER('c.oid')}`,
  columns: `select n.nspname || '.' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
      || case when a.attnotnull then ' not null' else '' end
      || coalesce(' default ' || pg_get_expr(ad.adbin, ad.adrelid), '') as v
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
    where ${USER_SCHEMAS} and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
      and c.relname <> '${MIGRATIONS_TABLE}' and ${NOT_EXTENSION_MEMBER('c.oid')}`,
  constraints: `select n.nspname || '.' || c.relname || ' ' || con.conname || ' ' || pg_get_constraintdef(con.oid) as v
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where ${USER_SCHEMAS} and c.relname <> '${MIGRATIONS_TABLE}' and ${NOT_EXTENSION_MEMBER('c.oid')}`,
  indexes: `select schemaname || ' ' || indexdef as v from pg_indexes i
    where schemaname not like 'pg\\_%' and schemaname <> 'information_schema'
      and tablename <> '${MIGRATIONS_TABLE}'
      and ${NOT_EXTENSION_MEMBER(`(quote_ident(i.schemaname) || '.' || quote_ident(i.tablename))::regclass`)}`,
  policies: `select schemaname || '.' || tablename || ' ' || policyname || ' ' || permissive || ' ' || cmd
      || ' roles=' || roles::text || ' using=' || coalesce(qual, '') || ' check=' || coalesce(with_check, '') as v
    from pg_policies`,
  triggers: `select pg_get_triggerdef(t.oid) as v from pg_trigger t where not t.tgisinternal
      and ${NOT_EXTENSION_MEMBER('t.oid')}`,
  functions: `select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') '
      || md5(pg_get_functiondef(p.oid)) || ' acl=' || coalesce(p.proacl::text, '') as v
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where ${USER_SCHEMAS} and p.prokind in ('f', 'p') and ${NOT_EXTENSION_MEMBER('p.oid')}`,
}

export async function takeSnapshot(client: pg.ClientBase): Promise<SchemaSnapshot> {
  const snapshot: SchemaSnapshot = {}
  for (const [key, query] of Object.entries(QUERIES)) {
    const { rows } = await client.query<{ v: string }>(query)
    snapshot[key] = rows.map((row) => row.v).sort()
  }
  return snapshot
}

/** 两个快照的差异（人能读的行）；一致返回空数组。 */
export function diffSnapshots(before: SchemaSnapshot, after: SchemaSnapshot): string[] {
  const lines: string[] = []
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = new Set(before[key] ?? [])
    const b = new Set(after[key] ?? [])
    for (const item of a) if (!b.has(item)) lines.push(`- [${key}] ${item}`)
    for (const item of b) if (!a.has(item)) lines.push(`+ [${key}] ${item}`)
  }
  return lines
}
