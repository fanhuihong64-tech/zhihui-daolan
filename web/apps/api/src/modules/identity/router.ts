import { AUTH_POLICY, SESSION_COOKIE, TWO_FACTOR_COOKIE } from '@zhijing/contract'
import type { Directory } from '../../auth/directory.js'
import { contractError } from '../../auth/errors.js'
import type { AuthService, Origin } from '../../auth/service.js'
import type { Principal, RequestContext } from '../../context.js'
import { guarded } from '../../orpc/implementer.js'

function originOf(context: RequestContext): Origin {
  return { ip: context.ip, userAgent: context.userAgent, traceId: context.traceId }
}

/** guarded 已保证非公开接口有 principal；这里只是把类型收窄。 */
function principalOf(context: RequestContext): Principal {
  if (!context.principal) throw contractError('UNAUTHENTICATED')
  return context.principal
}

function setSessionCookie(context: RequestContext, token: string) {
  context.cookies.set(SESSION_COOKIE, token, AUTH_POLICY.sessionIdleSeconds)
}

export interface IdentityDeps {
  auth: AuthService | undefined
  directory: Directory | undefined
}

/** auth.*、member.*、role.*、audit.*：契约里的身份与权限接口。 */
export function createIdentityRouters({
  auth: maybeAuth,
  directory: maybeDirectory,
}: IdentityDeps) {
  const auth = () => {
    if (!maybeAuth) throw contractError('SERVICE_UNAVAILABLE')
    return maybeAuth
  }
  const directory = () => {
    if (!maybeDirectory) throw contractError('SERVICE_UNAVAILABLE')
    return maybeDirectory
  }

  return {
    auth: {
      login: guarded.auth.login.handler(async ({ input, context }) => {
        const outcome = await auth().login(input.identifier, input.password, originOf(context))
        if (outcome.status === 'two_factor_required') {
          context.cookies.set(
            TWO_FACTOR_COOKIE,
            outcome.token,
            AUTH_POLICY.twoFactorChallengeSeconds,
          )
          return { status: outcome.status, expiresAt: outcome.expiresAt.toISOString() }
        }
        setSessionCookie(context, outcome.token)
        return { status: outcome.status, session: outcome.session }
      }),

      verifyTwoFactor: guarded.auth.verifyTwoFactor.handler(async ({ input, context }) => {
        const outcome = await auth().verifyTwoFactor(
          context.cookies.get(TWO_FACTOR_COOKIE),
          input,
          originOf(context),
        )
        context.cookies.clear(TWO_FACTOR_COOKIE)
        if (outcome.status !== 'signed_in') throw contractError('INVALID_TWO_FACTOR_CODE')
        setSessionCookie(context, outcome.token)
        return { status: outcome.status, session: outcome.session }
      }),

      logout: guarded.auth.logout.handler(async ({ context }) => {
        await auth().logout(principalOf(context), originOf(context))
        context.cookies.clear(SESSION_COOKIE)
        return { ok: true as const }
      }),

      session: guarded.auth.session.handler(async ({ context }) => {
        if (!context.session) throw contractError('UNAUTHENTICATED')
        return auth().describe(context.session)
      }),

      switchTenant: guarded.auth.switchTenant.handler(async ({ input, context }) =>
        auth().switchTenant(principalOf(context), input.tenantId, originOf(context)),
      ),

      enterProject: guarded.auth.enterProject.handler(async ({ input, context }) =>
        auth().enterProject(principalOf(context), input.projectId, originOf(context)),
      ),

      enterSystem: guarded.auth.enterSystem.handler(async ({ context }) =>
        auth().enterSystem(principalOf(context), originOf(context)),
      ),

      stepUp: guarded.auth.stepUp.handler(async ({ input, context }) => {
        const validUntil = await auth().stepUp(principalOf(context), input, originOf(context))
        return { validUntil: validUntil.toISOString() }
      }),

      requestPasswordReset: guarded.auth.requestPasswordReset.handler(
        async ({ input, context }) => {
          await auth().requestPasswordReset(input.identifier, originOf(context))
          return { accepted: true as const }
        },
      ),

      resetPassword: guarded.auth.resetPassword.handler(async ({ input, context }) => {
        await auth().resetPassword(input.token, input.newPassword, originOf(context))
        return { ok: true as const }
      }),

      twoFactor: {
        setup: guarded.auth.twoFactor.setup.handler(async ({ context }) =>
          auth().setupTwoFactor(principalOf(context)),
        ),
        enable: guarded.auth.twoFactor.enable.handler(async ({ input, context }) => ({
          recoveryCodes: await auth().enableTwoFactor(
            principalOf(context),
            input.code,
            originOf(context),
          ),
        })),
        disable: guarded.auth.twoFactor.disable.handler(async ({ context }) => {
          await auth().disableTwoFactor(principalOf(context), originOf(context))
          return { ok: true as const }
        }),
      },

      preview: {
        start: guarded.auth.preview.start.handler(async ({ input, context }) =>
          auth().startPreview(principalOf(context), input.roleKey, originOf(context)),
        ),
        stop: guarded.auth.preview.stop.handler(async ({ context }) =>
          auth().stopPreview(principalOf(context), originOf(context)),
        ),
      },
    },

    member: {
      list: guarded.member.list.handler(async ({ input, context }) =>
        directory().listMembers(principalOf(context), input),
      ),
      invite: guarded.member.invite.handler(async ({ input, context }) =>
        directory().invite(principalOf(context), input, originOf(context)),
      ),
      updateRole: guarded.member.updateRole.handler(async ({ input, context }) =>
        directory().updateMemberRole(principalOf(context), input, originOf(context)),
      ),
      disable: guarded.member.disable.handler(async ({ input, context }) =>
        directory().disable(principalOf(context), input, originOf(context)),
      ),
    },

    role: {
      list: guarded.role.list.handler(async ({ context }) => ({
        items: await directory().listRoles(principalOf(context)),
      })),
      get: guarded.role.get.handler(async ({ input, context }) =>
        directory().getRole(principalOf(context), input.key),
      ),
      create: guarded.role.create.handler(async ({ input, context }) =>
        directory().createRole(principalOf(context), input, originOf(context)),
      ),
      update: guarded.role.update.handler(async ({ input, context }) =>
        directory().updateCustomRole(principalOf(context), input, originOf(context)),
      ),
    },

    audit: {
      list: guarded.audit.list.handler(async ({ input, context }) =>
        directory().listAudit(principalOf(context), input),
      ),
    },
  }
}
