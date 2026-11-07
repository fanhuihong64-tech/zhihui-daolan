import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type pg from 'pg'

/** 迁移目录：up = migrations/<tag>.sql（drizzle-kit 生成 + 手写追加），down = migrations/down/<tag>.sql（手写）。 */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url))

/** 记录已执行迁移的表。不属于业务 schema，回滚检查的结构快照里会排除它。 */
export const MIGRATIONS_TABLE = 'zhijing_migrations'

/** 文件首行写这个标记的迁移不包在事务里执行（如 CREATE INDEX CONCURRENTLY）。 */
const NO_TRANSACTION_MARKER = '-- zhijing:no-transaction'

/** 防止两个进程同时迁移：会话级咨询锁。 */
const LOCK_KEY = 7_204_917_301

export interface Migration {
  tag: string
  up: string
  down: string
  checksum: string
  transactional: boolean
}

export interface AppliedMigration {
  tag: string
  checksum: string
  appliedAt: Date
}

interface Journal {
  entries: Array<{ idx: number; tag: string }>
}

/** 按 drizzle-kit 的 journal 顺序读取全部迁移；缺 down 脚本直接报错（每条迁移必须可回退）。 */
export async function loadMigrations(dir = MIGRATIONS_DIR): Promise<Migration[]> {
  const journal = JSON.parse(await readFile(`${dir}meta/_journal.json`, 'utf8')) as Journal
  const entries = [...journal.entries].sort((a, b) => a.idx - b.idx)
  return Promise.all(
    entries.map(async ({ tag }) => {
      const up = await readFile(`${dir}${tag}.sql`, 'utf8')
      let down: string
      try {
        down = await readFile(`${dir}down/${tag}.sql`, 'utf8')
      } catch {
        throw new Error(`迁移 ${tag} 缺少回退脚本 migrations/down/${tag}.sql`)
      }
      if (!down.replace(/--.*$/gm, '').trim()) throw new Error(`迁移 ${tag} 的回退脚本是空的`)
      return {
        tag,
        up,
        down,
        checksum: createHash('sha256').update(up).digest('hex'),
        transactional: !up.trimStart().startsWith(NO_TRANSACTION_MARKER),
      }
    }),
  )
}

export interface MigratorLogger {
  info(message: string): void
}

const silent: MigratorLogger = { info() {} }

/**
 * 迁移执行器：up / down / status。每条迁移单独一个事务（除非标记 no-transaction），
 * 执行前校验已执行迁移的校验和——已上线的迁移文件被改动会直接拒绝，必须新写一条迁移。
 */
export class Migrator {
  readonly #client: pg.ClientBase
  readonly #migrations: readonly Migration[]
  readonly #log: MigratorLogger

  constructor(
    client: pg.ClientBase,
    migrations: readonly Migration[],
    log: MigratorLogger = silent,
  ) {
    this.#client = client
    this.#migrations = migrations
    this.#log = log
  }

  async #ensureTable() {
    await this.#client.query(`
      CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
        tag text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`)
  }

  async #withLock<T>(fn: () => Promise<T>): Promise<T> {
    await this.#client.query('select pg_advisory_lock($1)', [LOCK_KEY])
    try {
      await this.#ensureTable()
      return await fn()
    } finally {
      await this.#client.query('select pg_advisory_unlock($1)', [LOCK_KEY])
    }
  }

  async applied(): Promise<AppliedMigration[]> {
    const exists = await this.#client.query('select to_regclass($1) as t', [MIGRATIONS_TABLE])
    if (!exists.rows[0]?.t) return []
    const { rows } = await this.#client.query<{ tag: string; checksum: string; applied_at: Date }>(
      `select tag, checksum, applied_at from ${MIGRATIONS_TABLE} order by tag`,
    )
    return rows.map((row) => ({ tag: row.tag, checksum: row.checksum, appliedAt: row.applied_at }))
  }

  async status() {
    const applied = new Map((await this.applied()).map((row) => [row.tag, row]))
    return this.#migrations.map((migration) => {
      const row = applied.get(migration.tag)
      return {
        tag: migration.tag,
        applied: Boolean(row),
        appliedAt: row?.appliedAt ?? null,
        modified: row ? row.checksum !== migration.checksum : false,
      }
    })
  }

  #verify(applied: AppliedMigration[]) {
    const known = new Map(this.#migrations.map((m) => [m.tag, m]))
    for (const row of applied) {
      const migration = known.get(row.tag)
      if (!migration)
        throw new Error(`数据库里有代码中不存在的迁移 ${row.tag}（代码版本比数据库旧？）`)
      if (migration.checksum !== row.checksum) {
        throw new Error(`迁移 ${row.tag} 在执行后被修改过；已执行的迁移不能改，请新写一条迁移`)
      }
    }
  }

  async #run(sql: string, transactional: boolean, after: () => Promise<unknown>) {
    if (!transactional) {
      await this.#client.query(sql)
      await after()
      return
    }
    await this.#client.query('BEGIN')
    try {
      await this.#client.query(sql)
      await after()
      await this.#client.query('COMMIT')
    } catch (error) {
      await this.#client.query('ROLLBACK')
      throw error
    }
  }

  /** 执行未执行的迁移；`to` 指定执行到哪一条（含）为止。返回本次执行的 tag。 */
  async up(options: { to?: string; steps?: number } = {}): Promise<string[]> {
    return this.#withLock(async () => {
      const applied = await this.applied()
      this.#verify(applied)
      const done = new Set(applied.map((row) => row.tag))
      let pending = this.#migrations.filter((m) => !done.has(m.tag))
      if (options.to) {
        const index = pending.findIndex((m) => m.tag === options.to)
        if (index < 0 && !done.has(options.to)) throw new Error(`没有名为 ${options.to} 的迁移`)
        pending = pending.slice(0, index + 1)
      }
      if (options.steps !== undefined) pending = pending.slice(0, options.steps)
      for (const migration of pending) {
        this.#log.info(`↑ ${migration.tag}`)
        await this.#run(migration.up, migration.transactional, () =>
          this.#client.query(`insert into ${MIGRATIONS_TABLE} (tag, checksum) values ($1, $2)`, [
            migration.tag,
            migration.checksum,
          ]),
        )
      }
      return pending.map((m) => m.tag)
    })
  }

  /** 回退：默认回退最近一条；`steps` 回退 N 条；`to` 回退到某条（不含，即该条保留）；`all` 全部回退。 */
  async down(options: { steps?: number; to?: string; all?: boolean } = {}): Promise<string[]> {
    return this.#withLock(async () => {
      const applied = await this.applied()
      this.#verify(applied)
      const byTag = new Map(this.#migrations.map((m) => [m.tag, m]))
      const ordered = this.#migrations.filter((m) => applied.some((row) => row.tag === m.tag))
      let targets = [...ordered].reverse()
      if (options.all) {
        // 全部
      } else if (options.to) {
        const index = ordered.findIndex((m) => m.tag === options.to)
        if (index < 0) throw new Error(`迁移 ${options.to} 未执行或不存在`)
        targets = ordered.slice(index + 1).reverse()
      } else {
        targets = targets.slice(0, options.steps ?? 1)
      }
      for (const { tag } of targets) {
        const migration = byTag.get(tag) as Migration
        this.#log.info(`↓ ${tag}`)
        await this.#run(migration.down, migration.transactional, () =>
          this.#client.query(`delete from ${MIGRATIONS_TABLE} where tag = $1`, [tag]),
        )
      }
      return targets.map((m) => m.tag)
    })
  }
}
