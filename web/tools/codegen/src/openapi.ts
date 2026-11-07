import { type AnyContractRouter, isContractProcedure } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4'
import {
  contract,
  entitySchemas,
  IDEMPOTENCY,
  type ProcedureMeta,
  permissionCatalog,
} from '@zhijing/contract'

export const API_INFO = {
  title: '知径 Zhijing API',
  version: '0.1.0',
  description:
    '由 @zhijing/contract 自动生成，请勿手改。错误响应只带错误 key（code）与参数（data），' +
    '原因与建议操作见契约错误目录。写接口接受 Idempotency-Key 请求头。',
} as const

type Operation = Record<string, unknown> & { parameters?: unknown[] }

interface ProcedureInfo {
  method: string
  path: string
  meta: ProcedureMeta
}

function collectProcedures(router: AnyContractRouter): ProcedureInfo[] {
  if (isContractProcedure(router)) {
    const { route, meta } = router['~orpc']
    if (!route.method || !route.path) return []
    return [{ method: route.method.toLowerCase(), path: route.path, meta: meta as ProcedureMeta }]
  }
  return Object.values(router).flatMap((child) => collectProcedures(child as AnyContractRouter))
}

/**
 * 把契约元信息写进 OpenAPI 扩展字段，让对接方从文档就能看到：
 * - x-zhijing-public / x-zhijing-session / x-zhijing-permission：无需登录 / 只需登录 / 所需权限点
 * - x-zhijing-step-up：敏感操作，需先完成二次验证
 * - 写接口的 Idempotency-Key 请求头参数
 */
function annotate(paths: Record<string, Record<string, Operation>>) {
  for (const { method, path, meta } of collectProcedures(contract)) {
    const operation = paths[path]?.[method]
    if (!operation) continue
    if (meta.public) operation['x-zhijing-public'] = true
    if (meta.session) operation['x-zhijing-session'] = true
    if (meta.stepUp) operation['x-zhijing-step-up'] = true
    if (meta.permission) {
      operation['x-zhijing-permission'] = meta.permission
      operation['x-zhijing-permission-label'] = permissionCatalog[meta.permission]
    }
    if (meta.idempotent) {
      operation.parameters = [
        ...(operation.parameters ?? []),
        {
          name: IDEMPOTENCY.header,
          in: 'header',
          required: false,
          description: `幂等键：${IDEMPOTENCY.ttlSeconds / 3600} 小时内同键重复提交返回同一结果`,
          schema: { type: 'string', pattern: '^[A-Za-z0-9_\\-:.]{8,128}$' },
        },
      ]
    }
  }
}

/** 从契约生成 OpenAPI 3.1 文档。 */
export async function generateOpenApi() {
  const generator = new OpenAPIGenerator({ schemaConverters: [new ZodToJsonSchemaConverter()] })
  const doc = await generator.generate(contract, {
    info: { ...API_INFO },
    servers: [{ url: '/', description: '当前部署' }],
    // 实体注册为 components/schemas，接口里以 $ref 引用
    commonSchemas: Object.fromEntries(
      Object.entries(entitySchemas).map(([name, schema]) => [
        name,
        { schema, strategy: 'output' as const },
      ]),
    ),
  })
  annotate((doc.paths ?? {}) as Record<string, Record<string, Operation>>)
  return doc
}
