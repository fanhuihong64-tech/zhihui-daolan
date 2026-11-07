import type { NamedJsonSchema } from '../json-schema.ts'

/**
 * 协议 JSON Schema → 语言无关的类型模型（Go、Kotlin 生成器共用）。
 * 只支持设备协议用到的子集：对象、string / integer / number / boolean、枚举、数组、
 * 「X 或 null」、record（对象 + additionalProperties）、$ref。遇到别的结构直接报错，避免生成出错的类型。
 */

export type TypeRef =
  | { kind: 'string' | 'integer' | 'number' | 'boolean' | 'map' }
  | { kind: 'named'; name: string }
  | { kind: 'array'; item: TypeRef }

export interface Field {
  /** JSON 字段名 */
  json: string
  type: TypeRef
  nullable: boolean
  description: string | undefined
}

export type Decl =
  | { kind: 'enum'; name: string; title: string | undefined; values: string[] }
  | { kind: 'struct'; name: string; title: string | undefined; fields: Field[] }

type Json = Record<string, unknown>

const pascal = (s: string) =>
  s
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0]?.toUpperCase() + w.slice(1))
    .join('')

/** 把一组 device.* schema 展开成去重、排序后的声明表。 */
export function buildModel(schemas: NamedJsonSchema[], group = 'device'): Decl[] {
  const decls = new Map<string, Decl>()
  const defs = new Map<string, Json>()
  const own = schemas.filter((s) => s.name.startsWith(`${group}.`))
  for (const { schema } of own) {
    for (const [name, def] of Object.entries((schema.$defs ?? {}) as Record<string, Json>))
      defs.set(name, def)
  }

  const add = (decl: Decl) => {
    const prev = decls.get(decl.name)
    if (prev && JSON.stringify(prev) !== JSON.stringify(decl))
      throw new Error(`协议类型 ${decl.name} 有两种不同定义`)
    decls.set(decl.name, decl)
  }

  const refName = (ref: string) => {
    const name = ref.replace('#/$defs/', '')
    const def = defs.get(name)
    if (!def) throw new Error(`找不到 $ref ${ref}`)
    declare(name, def)
    return name
  }

  /** 解析一个字段的类型；匿名枚举与匿名对象以「父类型 + 字段名」命名。 */
  const resolve = (node: Json, hint: string): { type: TypeRef; nullable: boolean } => {
    if (typeof node.$ref === 'string')
      return { type: { kind: 'named', name: refName(node.$ref) }, nullable: false }
    if (Array.isArray(node.anyOf)) {
      const parts = node.anyOf as Json[]
      const rest = parts.filter((p) => p.type !== 'null')
      if (rest.length !== 1 || parts.length !== 2) throw new Error(`${hint}：不支持的联合类型`)
      return { type: resolve(rest[0] as Json, hint).type, nullable: true }
    }
    let type = node.type
    let nullable = false
    if (Array.isArray(type)) {
      const rest = type.filter((t) => t !== 'null')
      if (rest.length !== 1) throw new Error(`${hint}：不支持的多类型`)
      nullable = rest.length !== type.length
      type = rest[0]
    }
    if (type === 'string' && Array.isArray(node.enum)) {
      add({
        kind: 'enum',
        name: hint,
        title: node.description as string | undefined,
        values: node.enum as string[],
      })
      return { type: { kind: 'named', name: hint }, nullable }
    }
    if (type === 'string' || type === 'integer' || type === 'number' || type === 'boolean')
      return { type: { kind: type }, nullable }
    if (type === 'array')
      return {
        type: { kind: 'array', item: resolve(node.items as Json, `${hint}Item`).type },
        nullable,
      }
    if (type === 'object') {
      if (!node.properties) return { type: { kind: 'map' }, nullable }
      declare(hint, node)
      return { type: { kind: 'named', name: hint }, nullable }
    }
    throw new Error(`${hint}：不支持的 JSON Schema 结构 ${JSON.stringify(node).slice(0, 120)}`)
  }

  function declare(name: string, def: Json) {
    if (decls.has(name)) return
    if (def.type === 'string' && Array.isArray(def.enum)) {
      add({
        kind: 'enum',
        name,
        title: def.title as string | undefined,
        values: def.enum as string[],
      })
      return
    }
    if (def.type !== 'object' || !def.properties)
      throw new Error(`${name}：顶层协议类型必须是对象或字符串枚举`)
    // 先占位，防止自引用死循环
    decls.set(name, { kind: 'struct', name, title: undefined, fields: [] })
    const required = new Set((def.required ?? []) as string[])
    const fields: Field[] = Object.entries(def.properties as Record<string, Json>).map(
      ([json, node]) => {
        const { type, nullable } = resolve(node, `${name}${pascal(json)}`)
        return {
          json,
          type,
          nullable: nullable || !required.has(json),
          description: node.description as string | undefined,
        }
      },
    )
    decls.set(name, { kind: 'struct', name, title: def.title as string | undefined, fields })
  }

  for (const { schema } of own) {
    if (typeof schema.$ref === 'string') refName(schema.$ref)
  }
  return [...decls.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** camelCase / 带点的枚举值 → 单词列表 */
export function words(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
}
