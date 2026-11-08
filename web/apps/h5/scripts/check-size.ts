/**
 * 构建后运行：首屏（index.html + 它直接引用的脚本与样式，不含点「看底图」才加载的 MapLibre / PMTiles 分块）gzip 后 < 60 KB。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const dist = join(import.meta.dirname, '..', 'dist')
const html = readFileSync(join(dist, 'index.html'), 'utf8')
const refs = [...html.matchAll(/(?:src|href)="\/(?:t\/)?(assets\/[^"]+\.(?:js|css))"/g)].map(
  (m) => m[1] as string,
)
let total = gzipSync(html).length
const parts = [`index.html ${total} B`]
for (const ref of refs) {
  const size = gzipSync(readFileSync(join(dist, ref))).length
  total += size
  parts.push(`${ref} ${size} B`)
}
const LIMIT = 60 * 1024
if (total >= LIMIT) {
  console.error(`✗ 首屏 ${total} B（gzip）超过 ${LIMIT} B：${parts.join('，')}`)
  process.exit(1)
}
console.log(`✓ 首屏 ${(total / 1024).toFixed(1)} KB（gzip，上限 60 KB）：${parts.join('，')}`)
