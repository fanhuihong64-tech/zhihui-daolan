import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { hashPassword } from 'better-auth/crypto'
import pg from 'pg'
import { pino } from 'pino'
import { createClient } from 'redis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LogMessageChannel } from '../src/auth/channel.js'
import { currentTotp } from '../src/auth/crypto.js'
import { AuthService, type Origin } from '../src/auth/service.js'
import { createPrincipal } from '../src/context.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d1'
// 测试口令只在本测试库里存在，用完即删
const PASSWORD = 'Ink-Wash-2026!'
const redisUrl = process.env.TEST_REDIS_URL

const codeOf = (e: unknown) => (e as { code?: string }).code

/**
 * 登录侧安全（v0.5 打磨）：
 * 1) 登录限流记 Redis——两个 AuthService 实例（模拟多实例部署）共享同一份计数，
 *    口径与原进程内版不变（每 IP 每分钟 N 次）。
 * 2) TOTP 防重放——同一账号的同一验证码只能成功用一次，跨实例同样拦得住
 *    （已用记录在 Redis 里）；恢复码路径不受影响。
 */
describe.skipIf(!hasTestDatabase() || !redisUrl)(
  '登录限流（Redis 共享）与 TOTP 防重放（PostgreSQL + Redis）',
  () => {
    let database: TestDatabase
    let admin: pg.Client
    let pool: pg.Pool
    let redis: ReturnType<typeof createClient>
    let authA: AuthService
    let authB: AuthService
    const channel = new LogMessageChannel(pino({ level: 'silent' }))
    const origin = (ip: string): Origin => ({ ip, userAgent: 'vitest', traceId: 'auth-sec' })
    const ip = `198.51.100.${Math.floor(Math.random() * 200) + 10}`

    async function addUser(email: string) {
      const hash = await hashPassword(PASSWORD)
      const { rows } = await admin.query<{ id: string }>(
        `insert into users (email, display_name, password_hash) values ($1, $2, $3) returning id`,
        [email, email.split('@')[0], hash],
      )
      const userId = rows[0]?.id as string
      await admin.query(
        `insert into memberships (tenant_id, user_id, role_key, data_scope) values ($1, $2, 'tenant.viewer', $3)`,
        [TENANT, userId, JSON.stringify({ kind: 'all', projectIds: [], regions: [] })],
      )
      return userId
    }

    beforeAll(async () => {
      database = await createTestDatabase({ prefix: 'zhijing_authsec' })
      admin = new pg.Client({ connectionString: database.adminUrl })
      await admin.connect()
      await admin.query('insert into tenants (id, name, slug, kind) values ($1, $2, $3, $4)', [
        TENANT,
        '安全测试',
        'auth-sec',
        'customer',
      ])
      await addUser('rl@sec.test')
      await addUser('totp@sec.test')

      redis = createClient({ url: redisUrl })
      await redis.connect()
      pool = createPool({ url: database.appUrl })
      const db = createDatabase(pool)
      const make = () =>
        new AuthService({
          db,
          secret: 'auth-sec-test-secret',
          adminUrl: 'http://admin.test',
          channel,
          ipAttemptsPerMinute: 3,
          redis,
        })
      authA = make()
      authB = make()
    }, 60_000)

    afterAll(async () => {
      await redis?.quit()
      await pool?.end()
      await admin?.end()
      await database?.drop()
    })

    it('限流跨实例共享：A 打满额度后，B 对同一 IP 立即限流；换 IP 不受牵连', async () => {
      for (let i = 0; i < 3; i += 1) {
        const err = await authA.login('rl@sec.test', 'wrong-password', origin(ip)).catch((e) => e)
        expect(codeOf(err)).toBe('INVALID_CREDENTIALS')
      }
      const blocked = await authB.login('rl@sec.test', 'wrong-password', origin(ip)).catch((e) => e)
      expect(codeOf(blocked)).toBe('RATE_LIMITED')
      const otherIp = await authB
        .login('rl@sec.test', 'wrong-password', origin('203.0.113.99'))
        .catch((e) => e)
      expect(codeOf(otherIp)).toBe('INVALID_CREDENTIALS')
    })

    let totpSecret = ''

    it('TOTP 防重放：同一验证码第一次登录可用、第二次被拦（跨实例）；恢复码不受影响', async () => {
      const userId = (
        await admin.query<{ id: string }>(`select id from users where email = 'totp@sec.test'`)
      ).rows[0]?.id as string
      const principal = createPrincipal({ userId, tenantId: TENANT, sessionId: null })
      const { secret } = await authA.setupTwoFactor(principal)
      totpSecret = secret
      const code = await currentTotp(secret)
      const recoveryCodes = await authA.enableTwoFactor(principal, code, origin('203.0.113.10'))
      expect(recoveryCodes.length).toBeGreaterThan(0)

      // 第一次用这个验证码登录：成功（开通确认是持有证明，不算一次认证使用）
      const challenge = await authB.login('totp@sec.test', PASSWORD, origin('203.0.113.11'))
      expect(challenge.status).toBe('two_factor_required')
      if (challenge.status !== 'two_factor_required') throw new Error('unreachable')
      const first = await authB.verifyTwoFactor(challenge.token, { code }, origin('203.0.113.11'))
      expect(first.status).toBe('signed_in')

      // 同一验证码第二次登录：被防重放拦下（已用标记在 Redis 里，跨实例共享）
      const challenge2 = await authA.login('totp@sec.test', PASSWORD, origin('203.0.113.12'))
      if (challenge2.status !== 'two_factor_required') throw new Error('unreachable')
      const replay = await authA
        .verifyTwoFactor(challenge2.token, { code }, origin('203.0.113.12'))
        .catch((e) => e)
      expect(codeOf(replay)).toBe('INVALID_TWO_FACTOR_CODE')

      // 恢复码路径照常可用
      const challenge3 = await authA.login('totp@sec.test', PASSWORD, origin('203.0.113.15'))
      if (challenge3.status !== 'two_factor_required') throw new Error('unreachable')
      const viaRecovery = await authA.verifyTwoFactor(
        challenge3.token,
        { recoveryCode: recoveryCodes[0] as string },
        origin('203.0.113.15'),
      )
      expect(viaRecovery.status).toBe('signed_in')
    })

    it('TOTP 正常路径：新窗口的验证码可以登录（只拦重放，不拦正常使用）', async () => {
      // 等到下一个时间窗再取码，避免与上一用例用过的窗口重合
      const waitMs = 30_000 - (Date.now() % 30_000) + 300
      await new Promise((resolve) => setTimeout(resolve, waitMs))
      const challenge = await authA.login('totp@sec.test', PASSWORD, origin('203.0.113.13'))
      expect(challenge.status).toBe('two_factor_required')
      if (challenge.status !== 'two_factor_required') throw new Error('unreachable')
      const ok = await authA.verifyTwoFactor(
        challenge.token,
        { code: await currentTotp(totpSecret) },
        origin('203.0.113.13'),
      )
      expect(ok.status).toBe('signed_in')
      // 而这个新码用第二次同样被拦
      const challenge2 = await authA.login('totp@sec.test', PASSWORD, origin('203.0.113.14'))
      if (challenge2.status !== 'two_factor_required') throw new Error('unreachable')
      const replay = await authA
        .verifyTwoFactor(
          challenge2.token,
          { code: await currentTotp(totpSecret) },
          origin('203.0.113.14'),
        )
        .catch((e) => e)
      expect(codeOf(replay)).toBe('INVALID_TWO_FACTOR_CODE')
    }, 45_000)
  },
)
