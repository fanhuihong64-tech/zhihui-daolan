import { deviceSchemas, entitySchemas, eventSchemas } from '@zhijing/contract'
import { z } from 'zod'

export interface NamedJsonSchema {
  /** 文件名（不含扩展名） */
  name: string
  schema: Record<string, unknown>
}

function toJsonSchema(name: string, schema: z.ZodType): NamedJsonSchema {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'output' }) as Record<
    string,
    unknown
  >
  return { name, schema: { $id: `https://zhijing.dev/schema/${name}.json`, ...json } }
}

/**
 * 实体、事件、设备协议 → JSON Schema（draft 2020-12）。
 * 这是 Go（网关）与 Kotlin（安卓）类型生成的中间产物。
 */
export function generateJsonSchemas(): NamedJsonSchema[] {
  const groups: Array<[string, Record<string, z.ZodType>]> = [
    ['entity', entitySchemas],
    ['event', eventSchemas],
    ['device', deviceSchemas],
  ]
  return groups
    .flatMap(([group, schemas]) =>
      Object.entries(schemas).map(([key, schema]) => toJsonSchema(`${group}.${key}`, schema)),
    )
    .sort((a, b) => (a.name < b.name ? -1 : 1))
}
