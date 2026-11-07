/**
 * 生产构建（vite build）后运行：确认组件预览页 /_design 与后台样张 /_preview 没有进生产包。
 * 两者只在开发环境与 --mode design 的预览构建里存在；标记是各自根节点的 data-testid。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dist = join(import.meta.dirname, '..', 'dist')
const MARKERS = ['zj-design-preview', 'zj-admin-preview']
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.(js|html)$/.test(f.name))
  .map((f) => join(f.parentPath, f.name))
const leaked = files.filter((f) => {
  const src = readFileSync(f, 'utf8')
  return MARKERS.some((m) => src.includes(m))
})
if (leaked.length > 0) {
  console.error(`✗ 预览页（/_design 或 /_preview）进了生产包：${leaked.join(', ')}`)
  process.exit(1)
}
console.log(`✓ 生产包不含 /_design 与 /_preview（检查 ${files.length} 个文件）`)
