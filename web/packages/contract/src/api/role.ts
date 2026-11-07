import { z } from 'zod'
import { API_PREFIX, expectedVersionSchema } from '../conventions/index.js'
import { permissionSchema, roleSchema } from '../entities/identity.js'
import { errorsFor } from '../errors/index.js'
import { DATA_SCOPE_KINDS } from '../permissions/index.js'
import { base } from './base.js'

const tags = ['role']
const roleKeySchema = z.string().min(1).max(64).meta({ description: '角色键' })

export const role = {
  list: base
    .meta({ permission: 'identity.role.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/roles`,
      summary: '角色列表',
      description: '本租户可用的内置角色模板与自定义角色；权限点已按套餐过滤。',
      tags,
    })
    .output(z.object({ items: z.array(roleSchema) })),

  get: base
    .meta({ permission: 'identity.role.read' })
    .route({ method: 'GET', path: `${API_PREFIX}/roles/{key}`, summary: '角色详情', tags })
    .errors(errorsFor('ROLE_NOT_FOUND'))
    .input(z.object({ key: roleKeySchema }))
    .output(roleSchema),

  create: base
    .meta({ permission: 'identity.role.manage', idempotent: true, stepUp: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/roles`,
      summary: '新建自定义角色',
      description: '权限点不能超出操作人自己拥有的、也不能超出本租户套餐。',
      tags,
    })
    .errors(errorsFor('GRANT_EXCEEDS_OWN', 'STEP_UP_REQUIRED'))
    .input(
      z.object({
        name: z.string().trim().min(1).max(30),
        description: z.string().trim().max(200).default(''),
        permissions: z.array(permissionSchema).min(1),
        defaultScope: z.enum(DATA_SCOPE_KINDS).default('all'),
      }),
    )
    .output(roleSchema),

  update: base
    .meta({ permission: 'identity.role.manage', idempotent: true, stepUp: true })
    .route({ method: 'PATCH', path: `${API_PREFIX}/roles/{key}`, summary: '修改自定义角色', tags })
    .errors(
      errorsFor(
        'ROLE_NOT_FOUND',
        'ROLE_NOT_EDITABLE',
        'GRANT_EXCEEDS_OWN',
        'VERSION_CONFLICT',
        'STEP_UP_REQUIRED',
      ),
    )
    .input(
      z.object({
        key: roleKeySchema,
        name: z.string().trim().min(1).max(30).optional(),
        description: z.string().trim().max(200).optional(),
        permissions: z.array(permissionSchema).min(1).optional(),
        defaultScope: z.enum(DATA_SCOPE_KINDS).optional(),
        expectedVersion: expectedVersionSchema,
      }),
    )
    .output(roleSchema),
}
