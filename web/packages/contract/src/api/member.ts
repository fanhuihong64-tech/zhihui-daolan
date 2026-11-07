import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  expectedVersionSchema,
  idSchema,
} from '../conventions/index.js'
import { dataScopeSchema, memberSchema, memberStatusSchema } from '../entities/identity.js'
import { errorsFor } from '../errors/index.js'
import { loginIdentifierSchema } from './auth.js'
import { base } from './base.js'

const tags = ['member']

export const memberListOutputSchema = cursorPageSchema(memberSchema).meta({
  id: 'MemberPage',
  title: '成员列表（一页）',
})

export const member = {
  list: base
    .meta({ permission: 'identity.member.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/members`,
      summary: '成员列表',
      description: '当前租户的成员，按加入时间从新到旧。',
      tags,
    })
    .errors(errorsFor('INVALID_CURSOR'))
    .input(cursorPageInputSchema.extend({ status: memberStatusSchema.optional() }))
    .output(memberListOutputSchema),

  invite: base
    .meta({ permission: 'identity.member.invite', idempotent: true, stepUp: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/members`,
      summary: '邀请成员',
      description:
        '按手机号或邮箱邀请。账号不存在时新建（无密码），并通过发送通道发出设置密码链接。',
      tags,
    })
    .errors(
      errorsFor('ROLE_NOT_FOUND', 'MEMBER_ALREADY_EXISTS', 'GRANT_EXCEEDS_OWN', 'STEP_UP_REQUIRED'),
    )
    .input(
      z.object({
        identifier: loginIdentifierSchema,
        displayName: z.string().trim().min(1).max(50),
        roleKey: z.string().min(1).max(64),
        dataScope: dataScopeSchema.optional(),
      }),
    )
    .output(memberSchema),

  updateRole: base
    .meta({ permission: 'identity.member.update', idempotent: true, stepUp: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/members/{id}/role`,
      summary: '修改成员角色与数据范围',
      tags,
    })
    .errors(
      errorsFor(
        'MEMBER_NOT_FOUND',
        'ROLE_NOT_FOUND',
        'GRANT_EXCEEDS_OWN',
        'LAST_ADMIN',
        'VERSION_CONFLICT',
        'STEP_UP_REQUIRED',
      ),
    )
    .input(
      z.object({
        id: idSchema,
        roleKey: z.string().min(1).max(64),
        dataScope: dataScopeSchema.optional(),
        expectedVersion: expectedVersionSchema,
      }),
    )
    .output(memberSchema),

  disable: base
    .meta({ permission: 'identity.member.remove', idempotent: true, stepUp: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/members/{id}/disable`,
      summary: '停用成员',
      description: '停用后该成员在本租户的会话立即失效；账号本身与其他租户的成员资格不受影响。',
      tags,
    })
    .errors(errorsFor('MEMBER_NOT_FOUND', 'LAST_ADMIN', 'VERSION_CONFLICT', 'STEP_UP_REQUIRED'))
    .input(z.object({ id: idSchema, expectedVersion: expectedVersionSchema }))
    .output(memberSchema),
}
