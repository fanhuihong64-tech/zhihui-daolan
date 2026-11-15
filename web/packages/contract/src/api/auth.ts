import { z } from 'zod'
import { API_PREFIX, idSchema, timestampSchema } from '../conventions/index.js'
import { loginResultSchema, sessionSchema } from '../entities/identity.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/** 会话 Cookie 名（HttpOnly、SameSite=Lax、生产 Secure）。 */
export const SESSION_COOKIE = 'zj_session'
/** 密码通过、等待动态验证码的临时 Cookie。 */
export const TWO_FACTOR_COOKIE = 'zj_2fa'

/** 账号策略：后端执行、前端用来提示，两边同一份。 */
export const AUTH_POLICY = {
  /** 会话空闲多久失效（滑动续期：每次使用都往后推） */
  sessionIdleSeconds: 12 * 3600,
  /** 会话最长存活，到期必须重新登录 */
  sessionAbsoluteSeconds: 7 * 24 * 3600,
  /** 距上次续期超过这么久才写库续期，避免每个请求都写 */
  sessionRenewAfterSeconds: 5 * 60,
  /** 连续失败多少次锁定 */
  maxFailedAttempts: 5,
  /** 锁定时长 */
  lockSeconds: 15 * 60,
  /** 同一 IP 每分钟最多尝试登录次数 */
  loginAttemptsPerMinutePerIp: 20,
  /** 密码通过后，必须在多久内输入动态验证码 */
  twoFactorChallengeSeconds: 5 * 60,
  /** 二次验证（step-up）有效期 */
  stepUpSeconds: 10 * 60,
  /** 找回密码链接有效期 */
  resetTokenSeconds: 30 * 60,
  /** 恢复码数量 */
  recoveryCodeCount: 10,
  passwordMinLength: 10,
  passwordMaxLength: 128,
} as const

/** 密码强度：返回未满足的规则（空数组即通过）。 */
export function checkPasswordStrength(password: string, identifiers: string[] = []): string[] {
  const failed: string[] = []
  if (password.length < AUTH_POLICY.passwordMinLength) {
    failed.push(`至少 ${AUTH_POLICY.passwordMinLength} 位`)
  }
  if (password.length > AUTH_POLICY.passwordMaxLength) {
    failed.push(`不超过 ${AUTH_POLICY.passwordMaxLength} 位`)
  }
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password))
  if (classes.length < 3) failed.push('包含大写字母、小写字母、数字、符号中的至少三类')
  if (/(.)\1{3,}/.test(password)) failed.push('不能有 4 个以上连续相同的字符')
  const lower = password.toLowerCase()
  for (const id of identifiers) {
    const local = id.toLowerCase().split('@')[0] ?? ''
    if (local.length >= 4 && lower.includes(local)) {
      failed.push('不能包含账号本身')
      break
    }
  }
  return failed
}

/** 登录标识：手机号（中国大陆 11 位）或邮箱。 */
export const loginIdentifierSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .meta({ description: '手机号或邮箱', example: '13800000000' })

export const passwordInputSchema = z
  .string()
  .min(1)
  .max(AUTH_POLICY.passwordMaxLength)
  .meta({ description: '密码' })

export const totpCodeSchema = z
  .string()
  .regex(/^\d{6}$/, '6 位数字')
  .meta({ description: '验证器 App 上的 6 位动态验证码' })

export const recoveryCodeSchema = z
  .string()
  .regex(/^[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}$/, '恢复码格式为 xxxxx-xxxxx')
  .meta({ description: '一次性恢复码' })

const ok = z.object({ ok: z.literal(true) })

const tags = ['auth']

export const auth = {
  login: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/auth/login`,
      summary: '登录',
      description:
        '手机号或邮箱 + 密码。成功时写入会话 Cookie；开启了双因素的账号返回 two_factor_required，' +
        '并写入临时 Cookie，随后调用 auth.verifyTwoFactor。连续失败会被锁定。',
      tags,
    })
    .errors(errorsFor('INVALID_CREDENTIALS', 'ACCOUNT_LOCKED', 'ACCOUNT_DISABLED', 'NOT_A_MEMBER'))
    .input(z.object({ identifier: loginIdentifierSchema, password: passwordInputSchema }))
    .output(loginResultSchema),

  verifyTwoFactor: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/auth/login/two-factor`,
      summary: '登录第二步：动态验证码',
      description: '输入验证器上的 6 位数字或一个恢复码（恢复码用后作废）。',
      tags,
    })
    .errors(errorsFor('INVALID_TWO_FACTOR_CODE', 'ACCOUNT_LOCKED'))
    .input(
      z.union([z.object({ code: totpCodeSchema }), z.object({ recoveryCode: recoveryCodeSchema })]),
    )
    .output(loginResultSchema),

  logout: base
    .meta({ session: true, allowInPreview: true })
    .route({ method: 'POST', path: `${API_PREFIX}/auth/logout`, summary: '登出', tags })
    .input(z.object({}).optional())
    .output(ok),

  session: base
    .meta({ session: true })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/auth/session`,
      summary: '当前会话',
      description: '账号、当前租户与可切换的租户、角色、生效权限点（已按套餐过滤）与数据范围。',
      tags,
    })
    .output(sessionSchema),

  switchTenant: base
    .meta({ session: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/auth/tenant`,
      summary: '切换租户',
      description: '只能切换到自己是有效成员的租户。切换后二次验证与角色预览清零。',
      tags,
    })
    .errors(errorsFor('NOT_A_MEMBER'))
    .input(z.object({ tenantId: idSchema }))
    .output(sessionSchema),

  enterProject: base
    .meta({ session: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/auth/enter-project`,
      summary: '进入项目',
      description:
        '把会话切到某个项目（项目必须在你的数据范围内）。进入后服务端记住这个项目，下次登录优先落到这里。',
      tags,
    })
    .errors(errorsFor('PROJECT_ACCESS_DENIED', 'NOT_A_MEMBER'))
    .input(z.object({ projectId: idSchema }))
    .output(sessionSchema),

  enterSystem: base
    .meta({ session: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/auth/enter-system`,
      summary: '返回系统',
      description:
        '从项目层回到系统层。只有拥有系统级权限点的账号可以回到系统；项目管理员会收到 SYSTEM_ACCESS_DENIED。',
      tags,
    })
    .errors(errorsFor('SYSTEM_ACCESS_DENIED', 'NOT_A_MEMBER'))
    .input(z.object({}).optional())
    .output(sessionSchema),

  stepUp: base
    .meta({ session: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/auth/step-up`,
      summary: '二次验证',
      description: '敏感操作前再次验证身份：开启双因素的账号用动态验证码，否则用密码。',
      tags,
    })
    .errors(errorsFor('INVALID_CREDENTIALS', 'INVALID_TWO_FACTOR_CODE', 'ACCOUNT_LOCKED'))
    .input(
      z.union([z.object({ code: totpCodeSchema }), z.object({ password: passwordInputSchema })]),
    )
    .output(z.object({ validUntil: timestampSchema })),

  requestPasswordReset: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/auth/password/reset-request`,
      summary: '找回密码：发送重设链接',
      description: '无论账号是否存在都返回相同结果，避免被用来探测账号。',
      tags,
    })
    .input(z.object({ identifier: loginIdentifierSchema }))
    .output(z.object({ accepted: z.literal(true) })),

  resetPassword: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/auth/password/reset`,
      summary: '找回密码：设置新密码',
      description: '成功后该账号所有会话下线，失败计数与锁定清零。',
      tags,
    })
    .errors(errorsFor('INVALID_RESET_TOKEN', 'WEAK_PASSWORD'))
    .input(
      z.object({
        token: z.string().min(16).max(256),
        newPassword: z.string().min(1).max(AUTH_POLICY.passwordMaxLength),
      }),
    )
    .output(ok),

  twoFactor: {
    setup: base
      .meta({ session: true, stepUp: true })
      .route({
        method: 'POST',
        path: `${API_PREFIX}/auth/two-factor/setup`,
        summary: '双因素：生成密钥',
        description: '生成新的 TOTP 密钥（尚未生效），用验证器扫码或手动输入后调用 enable。',
        tags,
      })
      .input(z.object({}).optional())
      .output(
        z.object({
          secret: z.string().meta({ description: 'Base32 密钥，供手动输入' }),
          otpauthUrl: z.string().meta({ description: 'otpauth:// 链接，可生成二维码' }),
        }),
      ),

    enable: base
      .meta({ session: true })
      .route({
        method: 'POST',
        path: `${API_PREFIX}/auth/two-factor/enable`,
        summary: '双因素：验证并开启',
        description: '用验证器上的当前验证码确认绑定。返回的恢复码只展示这一次。',
        tags,
      })
      .errors(errorsFor('INVALID_TWO_FACTOR_CODE'))
      .input(z.object({ code: totpCodeSchema }))
      .output(z.object({ recoveryCodes: z.array(z.string()) })),

    disable: base
      .meta({ session: true, stepUp: true })
      .route({
        method: 'POST',
        path: `${API_PREFIX}/auth/two-factor/disable`,
        summary: '双因素：关闭',
        tags,
      })
      .errors(errorsFor('TWO_FACTOR_NOT_ENABLED'))
      .input(z.object({}).optional())
      .output(ok),
  },

  preview: {
    start: base
      .meta({ permission: 'identity.role.preview' })
      .route({
        method: 'POST',
        path: `${API_PREFIX}/auth/preview`,
        summary: '以某角色视角查看',
        description:
          '会话切换为该角色在本租户内的权限（只读）：所有写接口返回 READ_ONLY_PREVIEW，开始与结束都记审计。',
        tags,
      })
      .errors(errorsFor('ROLE_NOT_FOUND'))
      .input(z.object({ roleKey: z.string().min(1).max(64) }))
      .output(sessionSchema),

    stop: base
      .meta({ session: true, allowInPreview: true })
      .route({
        method: 'DELETE',
        path: `${API_PREFIX}/auth/preview`,
        summary: '退出角色视角',
        tags,
      })
      .output(sessionSchema),
  },
}
