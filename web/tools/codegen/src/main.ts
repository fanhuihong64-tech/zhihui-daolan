import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { generateJsonSchemas } from './json-schema.ts'
import { generateOpenApi } from './openapi.ts'
import { JSON_SCHEMA_DIR, OPENAPI_FILE } from './paths.ts'
import { goTarget } from './targets/go.ts'
import { kotlinTarget } from './targets/kotlin.ts'

const toJson = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

async function main() {
  const openapi = await generateOpenApi()
  await writeFile(OPENAPI_FILE, toJson(openapi))
  console.log(
    `✓ OpenAPI 3.1  → packages/sdk/openapi.json（${Object.keys(openapi.paths ?? {}).length} 个路径）`,
  )

  // 先清空再写，删掉契约里已移除的 schema
  await mkdir(JSON_SCHEMA_DIR, { recursive: true })
  for (const file of await readdir(JSON_SCHEMA_DIR)) {
    if (file.endsWith('.json')) await rm(`${JSON_SCHEMA_DIR}${file}`)
  }
  const schemas = generateJsonSchemas()
  for (const { name, schema } of schemas) {
    await writeFile(`${JSON_SCHEMA_DIR}${name}.json`, toJson(schema))
  }
  console.log(`✓ JSON Schema  → packages/sdk/json-schema/（${schemas.length} 个）`)

  for (const target of [goTarget, kotlinTarget]) {
    if (!target.enabled) {
      console.log(`- ${target.name}：M1 启用，跳过`)
      continue
    }
    await target.generate(schemas)
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
