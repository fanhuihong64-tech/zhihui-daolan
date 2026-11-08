/**
 * 在 web/ 下运行：pnpm lint:styles
 * 扫描组件库与后台应用的源码（.ts / .tsx / .css），命中任一规则即退出码 1。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkSource, type Violation } from './rules.ts'

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

/** 受检目录：组件库与所有前端应用的 src（tokens 生成物本身就是色值来源，不在此列） */
const TARGETS = [
  'packages/ui/src',
  'packages/icons/src',
  'apps/admin/src',
  'apps/admin/e2e',
  'apps/h5/src',
  'apps/h5/e2e',
]
const EXT = /\.(?:tsx?|css)$/

function walk(dir: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (name === 'node_modules' || name === 'dist' || name.endsWith('.gen.ts')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (EXT.test(name)) out.push(path)
  }
}

const files: string[] = []
for (const t of TARGETS) walk(join(webRoot, t), files)

if (files.length === 0) {
  console.error('✗ 样式检查没有找到任何文件：检查 TARGETS 路径是否还对')
  process.exit(1)
}

const violations: Violation[] = []
for (const file of files) {
  violations.push(...checkSource(relative(webRoot, file), readFileSync(file, 'utf8')))
}

if (violations.length > 0) {
  for (const v of violations) {
    console.error(`${v.file}:${v.line}:${v.column}  [${v.rule}] ${v.text}\n  ${v.message}`)
  }
  console.error(`\n✗ 样式检查：${violations.length} 处违规（${files.length} 个文件）`)
  process.exit(1)
}
console.log(`✓ 样式检查通过（${files.length} 个文件，无任意值、裸色值与禁用写法）`)
