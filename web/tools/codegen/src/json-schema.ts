import {
  datasetSchemas,
  deviceSchemas,
  entitySchemas,
  eventSchemas,
  packageSchemas,
} from '@zhijing/contract'
import { z } from 'zod'

export interface NamedJsonSchema {
  /** 文件名（不含扩展名） */
  name: string
  schema: Record<string, unknown>
}

/** io：实体与事件描述“服务端给出的样子”（output）；数据集描述“作者要写的样子”（input，带默认值的字段可省略） */
function toJsonSchema(
  name: string,
  schema: z.ZodType,
  io: 'input' | 'output' = 'output',
): NamedJsonSchema {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12', io }) as Record<string, unknown>
  return { name, schema: { $id: `https://zhijing.dev/schema/${name}.json`, ...json } }
}

/**
 * 实体、事件、设备协议、数据集格式、内容包格式 → JSON Schema（draft 2020-12）。
 * 这是 Go（网关）与 Kotlin（安卓）类型生成的中间产物；dataset.* 给数据集作者与导入工具校验用。
 */
export function generateJsonSchemas(): NamedJsonSchema[] {
  const groups: Array<[string, Record<string, z.ZodType>]> = [
    ['entity', entitySchemas],
    ['event', eventSchemas],
    ['device', deviceSchemas],
    ['dataset', datasetSchemas],
    ['package', packageSchemas],
  ]
  return groups
    .flatMap(([group, schemas]) =>
      Object.entries(schemas).map(([key, schema]) =>
        toJsonSchema(`${group}.${key}`, schema, group === 'dataset' ? 'input' : 'output'),
      ),
    )
    .sort((a, b) => (a.name < b.name ? -1 : 1))
}
