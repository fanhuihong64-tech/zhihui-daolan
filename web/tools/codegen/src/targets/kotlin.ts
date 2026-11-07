import { buildModel, type Decl, type Field, type TypeRef, words } from './model.ts'
import type { CodegenTarget } from './types.ts'

export const KOTLIN_PROTOCOL_FILE =
  'android/core/src/main/kotlin/com/zhijing/core/generated/protocol/Protocol.kt'
/** 内容包格式（package.*，docs/内容包格式.md） */
export const KOTLIN_PACKAGE_FILE =
  'android/core/src/main/kotlin/com/zhijing/core/generated/pkg/ContentPackage.kt'

function ktType(type: TypeRef): string {
  switch (type.kind) {
    case 'string':
      return 'String'
    case 'integer':
      return 'Long'
    case 'number':
      return 'Double'
    case 'boolean':
      return 'Boolean'
    case 'map':
      return 'JsonObject'
    case 'array':
      return `List<${ktType(type.item)}>`
    case 'named':
      return type.name
  }
}

const KEYWORDS = new Set(['in', 'is', 'as', 'fun', 'val', 'var', 'object', 'when', 'type', 'class'])

function property(field: Field): string {
  const name = KEYWORDS.has(field.json) ? `\`${field.json}\`` : field.json
  const type = ktType(field.type)
  const doc = field.description ? `    /** ${field.description.replace(/\*\//g, '* /')} */\n` : ''
  return `${doc}    val ${name}: ${type}${field.nullable ? '? = null' : ''},`
}

function renderDecl(decl: Decl): string {
  const doc = decl.title ? `/** ${decl.title} */\n` : ''
  if (decl.kind === 'enum') {
    const entries = decl.values.map(
      (v) => `    @SerialName(${JSON.stringify(v)})\n    ${words(v).join('_').toUpperCase()},`,
    )
    return `${doc}@Serializable\nenum class ${decl.name} {\n${entries.join('\n')}\n}`
  }
  if (decl.fields.length === 0) return `${doc}@Serializable\nclass ${decl.name}`
  return `${doc}@Serializable\ndata class ${decl.name}(\n${decl.fields.map(property).join('\n')}\n)`
}

export function renderKotlin(
  decls: Decl[],
  group = 'device',
  pkg = 'com.zhijing.core.generated.protocol',
): string {
  return [
    `// 由 @zhijing/contract 的 ${group}.* 生成（在 web/ 下运行 pnpm gen），勿手改。`,
    '@file:Suppress("unused")',
    '',
    `package ${pkg}`,
    '',
    'import kotlinx.serialization.SerialName',
    'import kotlinx.serialization.Serializable',
    'import kotlinx.serialization.json.JsonObject',
    '',
    ...decls.map((d) => `${renderDecl(d)}\n`),
  ].join('\n')
}

/** JSON Schema → Kotlin（kotlinx.serialization，安卓终端使用）。 */
export const kotlinTarget: CodegenTarget = {
  name: 'kotlin',
  enabled: true,
  async generate(schemas) {
    return [
      { path: KOTLIN_PROTOCOL_FILE, content: renderKotlin(buildModel(schemas)) },
      {
        path: KOTLIN_PACKAGE_FILE,
        content: renderKotlin(
          buildModel(schemas, 'package'),
          'package',
          'com.zhijing.core.generated.pkg',
        ),
      },
    ]
  },
}
