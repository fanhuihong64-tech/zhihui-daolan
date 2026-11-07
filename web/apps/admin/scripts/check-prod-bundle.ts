/**
 * 生产构建（vite build）后运行：确认组件预览页没有进生产包。
 * /_design 只在开发环境与 --mode design 的预览构建里存在。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dist = join(import.meta.dirname, '..', 'dist')
const MARKER = 'zj-design-preview'
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.(js|html)$/.test(f.name))
  .map((f) => join(f.parentPath, f.name))
const leaked = files.filter((f) => readFileSync(f, 'utf8').includes(MARKER))
if (leaked.length > 0) {
  console.error(`✗ 组件预览页进了生产包：${leaked.join(', ')}`)
  process.exit(1)
}
console.log(`✓ 生产包不含 /_design（检查 ${files.length} 个文件）`)
