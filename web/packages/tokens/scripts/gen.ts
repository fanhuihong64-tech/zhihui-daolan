/**
 * pnpm gen：tokens.source.json → CSS 变量 / Tailwind 4 @theme / TS 常量 / JSON / Kotlin / 对比度报告。
 * 生成后由 package.json 的 gen 脚本统一 biome 格式化，再由 CI 用 git status 检查漂移。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, relative } from 'node:path'
import { contrastChecks } from './lib/contrast.ts'
import { emitCss, emitTailwind } from './lib/emit-css.ts'
import { emitContrastReport, emitJson } from './lib/emit-json.ts'
import { emitKotlin } from './lib/emit-kotlin.ts'
import { emitTs } from './lib/emit-ts.ts'
import { buildModel } from './lib/model.ts'
import {
  CONTRAST_FILE,
  CSS_FILE,
  JSON_FILE,
  KOTLIN_FILE,
  TAILWIND_FILE,
  TS_FILE,
} from './lib/paths.ts'

const model = buildModel()
const outputs: [string, string][] = [
  [CSS_FILE, emitCss(model)],
  [TAILWIND_FILE, emitTailwind(model)],
  [JSON_FILE, emitJson(model)],
  [TS_FILE, emitTs(model)],
  [KOTLIN_FILE, emitKotlin(model)],
  [CONTRAST_FILE, emitContrastReport(model)],
]

const root = new URL('../../../../', import.meta.url).pathname
for (const [file, content] of outputs) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  console.log(`✓ ${relative(root, file)}`)
}

const failed = contrastChecks(model).filter((c) => c.ratio < c.min)
if (failed.length > 0) {
  console.error(`✗ ${failed.length} 项对比度未达标，见 generated/CONTRAST.md`)
  process.exit(1)
}
