import { oc } from '@orpc/contract'
import { createRouterClient, implement, ORPCError } from '@orpc/server'
import type { ProcedureMeta } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { createDatabase, createPool, type IdempotencyStore, PgIdempotencyStore } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { RequestContext } from '../src/context.js'
import { createPrincipal } from '../src/context.js'
import { InMemoryIdempotencyStore } from '../src/idempotency/memory-store.js'
import { runIdempotent } from '../src/idempotency/middleware.js'

const TENANT = '019a5d00-0000-7000-8000-000000000001'

/** 一个最小契约：一个幂等写接口 + 一个非幂等写接口，用来单独验证中间件。 */
const contract = {
  create: oc
    .$meta<ProcedureMeta>({})
    .meta({ idempotent: true })
    .input(z.object({ name: z.string(), tags: z.array(z.string()).default([]) }))
    .output(z.object({ id: z.string(), name: z.string() })),
  plain: oc
    .$meta<ProcedureMeta>({})
    .input(z.object({ name: z.string() }))
    .output(z.object({ id: z.string() })),
}

const silentLogger = {
  info() {},
  error() {},
  warn() {},
  debug() {},
} as unknown as RequestContext['logger']

function setup(store: IdempotencyStore) {
  let calls = 0
  let gate: Promise<void> | undefined
  let failNext = false
  const os = implement(contract)
    .$context<RequestContext>()
    .use(({ context, path, procedure, next }, input, output) =>
      runIdempotent({
        context,
        path,
        meta: procedure['~orpc'].meta as ProcedureMeta,
        input,
        next: async () => next(),
        outputOf: (result) => result.output,
        replay: (value) => output(value as never),
      }),
    )
  const router = {
    create: os.create.handler(async ({ input }) => {
      calls += 1
      if (gate) await gate
      if (failNext) {
        failNext = false
        throw new Error('业务失败')
      }
      return { id: uuidv7(), name: input.name }
    }),
    plain: os.plain.handler(async () => {
      calls += 1
      return { id: uuidv7() }
    }),
  }
  const clientWith = (idempotencyKey?: string) =>
    createRouterClient(router, {
      context: (): RequestContext => ({
        traceId: 't',
        logger: silentLogger,
        principal: createPrincipal({ userId: 'u', tenantId: TENANT, permissions: new Set() }),
        idempotencyKey,
        idempotency: store,
        cookies: { get: () => undefined, set: () => {}, clear: () => {} },
        ip: '127.0.0.1',
        userAgent: undefined,
      }),
    })
  return {
    clientWith,
    get calls() {
      return calls
    },
    block() {
      let release = () => {}
      gate = new Promise<void>((resolve) => {
        release = resolve
      })
      return () => {
        gate = undefined
        release()
      }
    },
    failOnce() {
      failNext = true
    },
  }
}

function suite(name: string, makeStore: () => IdempotencyStore) {
  describe(name, () => {
    it('没带键：照常执行', async () => {
      const t = setup(makeStore())
      await t.clientWith().create({ name: 'a' })
      await t.clientWith().create({ name: 'a' })
      expect(t.calls).toBe(2)
    })

    it('同键同内容：只执行一次，重放首次结果（入参字段顺序不同也算同内容）', async () => {
      const t = setup(makeStore())
      const key = `key-${uuidv7()}`
      const first = await t.clientWith(key).create({ name: 'a', tags: ['x', 'y'] })
      const second = await t.clientWith(key).create({ tags: ['x', 'y'], name: 'a' })
      expect(second).toEqual(first)
      expect(t.calls).toBe(1)
    })

    it('同键不同内容：IDEMPOTENCY_KEY_REUSED', async () => {
      const t = setup(makeStore())
      const key = `key-${uuidv7()}`
      await t.clientWith(key).create({ name: 'a' })
      const error = await t
        .clientWith(key)
        .create({ name: 'b' })
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ORPCError)
      expect((error as ORPCError<string, unknown>).code).toBe('IDEMPOTENCY_KEY_REUSED')
      expect((error as ORPCError<string, unknown>).status).toBe(422)
    })

    it('首次还在处理：IDEMPOTENCY_IN_PROGRESS', async () => {
      const t = setup(makeStore())
      const key = `key-${uuidv7()}`
      const release = t.block()
      const first = t.clientWith(key).create({ name: 'a' })
      await new Promise((resolve) => setTimeout(resolve, 50))
      const error = await t
        .clientWith(key)
        .create({ name: 'a' })
        .catch((e: unknown) => e)
      expect((error as ORPCError<string, unknown>).code).toBe('IDEMPOTENCY_IN_PROGRESS')
      release()
      await first
      expect(t.calls).toBe(1)
    })

    it('业务失败：释放键，同键重试会真正再执行', async () => {
      const t = setup(makeStore())
      const key = `key-${uuidv7()}`
      t.failOnce()
      await expect(t.clientWith(key).create({ name: 'a' })).rejects.toThrow()
      const retried = await t.clientWith(key).create({ name: 'a' })
      expect(retried.name).toBe('a')
      expect(t.calls).toBe(2)
    })

    it('键格式不对：VALIDATION_FAILED', async () => {
      const t = setup(makeStore())
      const error = await t
        .clientWith('短')
        .create({ name: 'a' })
        .catch((e: unknown) => e)
      expect((error as ORPCError<string, unknown>).code).toBe('VALIDATION_FAILED')
      expect(t.calls).toBe(0)
    })

    it('非幂等接口忽略键', async () => {
      const t = setup(makeStore())
      const key = `key-${uuidv7()}`
      await t.clientWith(key).plain({ name: 'a' })
      await t.clientWith(key).plain({ name: 'a' })
      expect(t.calls).toBe(2)
    })
  })
}

suite('幂等中间件 · 内存存储', () => new InMemoryIdempotencyStore())

describe.skipIf(!hasTestDatabase())('幂等中间件 · PostgreSQL 存储', () => {
  let database: TestDatabase
  let pool: pg.Pool
  let store: PgIdempotencyStore

  beforeAll(async () => {
    database = await createTestDatabase({ seed: true })
    pool = createPool({ url: database.appUrl })
    store = new PgIdempotencyStore(createDatabase(pool))
  })
  afterAll(async () => {
    await pool?.end()
    await database?.drop()
  })

  suite('PgIdempotencyStore', () => store)

  it('键落在 idempotency_keys 表里，带 24h 过期时间', async () => {
    const t = setup(store)
    const key = `key-${uuidv7()}`
    await t.clientWith(key).create({ name: 'persisted' })
    const admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    try {
      const { rows } = await admin.query(
        `select status, operation, extract(epoch from expires_at - created_at)::int as ttl
           from idempotency_keys where scope = $1`,
        [`${TENANT}:create:${key}`],
      )
      expect(rows[0]).toEqual({ status: 'completed', operation: 'create', ttl: 86_400 })
    } finally {
      await admin.end()
    }
  })
})
