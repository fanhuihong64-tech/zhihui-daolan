/**
 * 包体分析（B2-3）：跑一次带收集插件的构建，输出
 * - chunk 榜（前 15，含 gzip/brotli 估算）
 * - node_modules 包体积榜（前 10，按渲染后字节聚合）
 * - 首屏 JS 估算（入口 chunk 的静态 imports 闭包）
 * 结果同时写 results/bundle-summary.json。用法：node bundle-report.ts
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { brotliCompressSync, gzipSync } from 'node:zlib'

const HERE = dirname(new URL(import.meta.url).pathname)
const WEB = join(HERE, '..', '..')
const ADMIN = join(WEB, 'apps/admin')

const run = spawnSync(
  'npx',
  ['vite', 'build', '--config', '../../tools/perf/vite.report.config.ts'],
  {
    cwd: ADMIN,
    stdio: 'inherit',
  },
)
if (run.status !== 0) {
  console.error('构建失败')
  process.exit(1)
}

interface Mod {
  id: string
  bytes: number
}
interface Chunk {
  file: string
  bytes: number
  imports: string[]
  modules: Mod[]
}
const data = JSON.parse(readFileSync(join(HERE, 'results', 'bundle-modules.json'), 'utf8')) as {
  chunks: Chunk[]
}

const dist = join(ADMIN, 'dist-report')
function sizes(file: string): { raw: number; gz: number; br: number } {
  try {
    const buf = readFileSync(join(dist, file))
    return { raw: buf.length, gz: gzipSync(buf).length, br: brotliCompressSync(buf).length }
  } catch {
    return { raw: 0, gz: 0, br: 0 }
  }
}
const kb = (n: number): number => Math.round(n / 102.4) / 10

const chunkRows = data.chunks
  .map((c) => ({ file: c.file, ...sizes(c.file) }))
  .sort((a, b) => b.raw - a.raw)
  .slice(0, 15)

const packageBytes = new Map<string, number>()
for (const chunk of data.chunks)
  for (const m of chunk.modules) {
    const idx = m.id.lastIndexOf('node_modules/')
    const rest = idx >= 0 ? m.id.slice(idx + 'node_modules/'.length) : ''
    const pkg = rest
      ? rest.startsWith('@')
        ? rest.split('/').slice(0, 2).join('/')
        : (rest.split('/')[0] ?? '(本仓源码)')
      : '(本仓源码)'
    packageBytes.set(pkg, (packageBytes.get(pkg) ?? 0) + m.bytes)
  }
const packageRows = [...packageBytes.entries()]
  .map(([pkg, bytes]) => ({ pkg, bytes }))
  .sort((a, b) => b.bytes - a.bytes)
  .slice(0, 10)

// 入口闭包：index-*.js 沿 imports 静态展开（动态 imports 不算，那是懒加载）
const byFile = new Map(data.chunks.map((c) => [c.file, c]))
const entry = data.chunks.find((c) => /assets\/index-[^/]+\.js$/.test(c.file))
const closure = new Set<string>()
const walk = (f: string): void => {
  if (closure.has(f)) return
  closure.add(f)
  for (const imp of byFile.get(f)?.imports ?? []) walk(imp)
}
if (entry) walk(entry.file)
let firstRaw = 0,
  firstGz = 0,
  firstBr = 0
for (const f of closure) {
  const s = sizes(f)
  firstRaw += s.raw
  firstGz += s.gz
  firstBr += s.br
}

const summary = {
  at: new Date().toISOString(),
  topChunks: chunkRows.map((c) => ({
    file: c.file,
    rawKB: kb(c.raw),
    gzipKB: kb(c.gz),
    brotliKB: kb(c.br),
  })),
  topPackages: packageRows.map((p) => ({ pkg: p.pkg, renderedKB: kb(p.bytes) })),
  firstScreenJs: {
    chunks: [...closure],
    rawKB: kb(firstRaw),
    gzipKB: kb(firstGz),
    brotliKB: kb(firstBr),
  },
}
writeFileSync(join(HERE, 'results', 'bundle-summary.json'), JSON.stringify(summary, null, 2))
rmSync(join(ADMIN, 'dist-report'), { recursive: true, force: true })
console.log('=== chunk 榜（raw / gzip / brotli KB）===')
for (const c of summary.topChunks)
  console.log(`${c.file}: ${c.rawKB} / ${c.gzipKB} / ${c.brotliKB}`)
console.log('=== 包体积榜（渲染后 KB）===')
for (const p of summary.topPackages) console.log(`${p.pkg}: ${p.renderedKB}`)
console.log(
  `=== 首屏 JS 闭包：${closure.size} 个 chunk，raw ${kb(firstRaw)}KB / gzip ${kb(firstGz)}KB / brotli ${kb(firstBr)}KB ===`,
)
