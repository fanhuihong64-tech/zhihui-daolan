/**
 * 缩略图派生耗时对比（B4-1）：同一张图，「改前算法」vs「改后算法」各跑几轮取中位数。
 *
 * 改前（B4-1 之前）：三档 × WebP/AVIF，每档都从原图重新解码；AVIF 只出 320/960。
 * 改后：原图解码一次 → 长边 1920 → 依次缩 960、320，只出 WebP。
 *
 * 用法：node tools/perf/derive-bench.ts [图片路径]
 * 不给路径时用 ffmpeg 现造一张 6000×4000 的噪点照片（约 20 MB）。
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
// sharp 装在 apps/api 下（perf 工具不重复声明依赖）
const requireFromApi = createRequire(join(HERE, '../../apps/api/package.json'))

/** sharp 的最小类型（perf 工具不单独声明 sharp 依赖，只借 apps/api 装的这一份） */
interface SharpLike {
  metadata(): Promise<{ width?: number; height?: number }>
  rotate(): SharpLike
  resize(options: { width: number; withoutEnlargement?: boolean }): SharpLike
  webp(options: { quality: number }): SharpLike
  avif(options: { quality: number; effort: number }): SharpLike
  toBuffer(options?: { resolveWithObject?: boolean }): Promise<unknown>
}
const sharp = requireFromApi('sharp') as (
  input: Uint8Array,
  options?: { limitInputPixels?: number },
) => SharpLike

const MAX_PIXELS = 200_000_000
const THUMB_WIDTHS = [320, 960, 1920]

async function oldDerive(source: Uint8Array) {
  const meta = await sharp(source, { limitInputPixels: MAX_PIXELS }).metadata()
  const width = meta.width ?? 0
  const widths = THUMB_WIDTHS.filter((w) => w < width)
  if (!widths.length) widths.push(width)
  const out: { format: string; width: number; bytes: number }[] = []
  for (const w of widths) {
    for (const format of ['webp', 'avif'] as const) {
      if (format === 'avif' && w > 960 && w !== width) continue
      const pipeline = sharp(source, { limitInputPixels: MAX_PIXELS })
        .rotate()
        .resize({ width: w, withoutEnlargement: true })
      const { data, info } = (await (format === 'webp'
        ? pipeline.webp({ quality: 80 })
        : pipeline.avif({ quality: 50, effort: 2 })
      ).toBuffer({ resolveWithObject: true })) as {
        data: Buffer
        info: { width: number; height: number }
      }
      out.push({ format, width: info.width, bytes: data.byteLength })
    }
  }
  return out
}

async function newDerive(source: Uint8Array) {
  const { renderWebpVariants } = (await import('../../apps/api/src/modules/media/derive.ts')) as {
    renderWebpVariants: (
      source: Uint8Array,
      store: (data: Uint8Array, width: number, height: number) => Promise<{ assetId: string }>,
    ) => Promise<{ format: string; width: number; byteSize: number }[]>
  }
  return renderWebpVariants(source, async () => ({ assetId: 'x' }))
}

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zj-derive-'))
  const path = join(dir, 'photo.jpg')
  const r = spawnSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=6000x4000',
    '-vf',
    'noise=alls=38:allf=t',
    '-frames:v',
    '1',
    '-q:v',
    '1',
    path,
  ])
  if (r.status !== 0) throw new Error(r.stderr.toString())
  return path
}

async function timeIt(label: string, runs: number, fn: (bytes: Uint8Array) => Promise<unknown>) {
  const path = process.argv[2] ?? fixture()
  const bytes = new Uint8Array(readFileSync(path))
  const samples: number[] = []
  let last: unknown
  for (let i = 0; i < runs; i += 1) {
    const started = performance.now()
    last = await fn(bytes)
    samples.push(performance.now() - started)
  }
  samples.sort((a, b) => a - b)
  const median = samples[Math.floor(samples.length / 2)] ?? 0
  console.log(
    `${label.padEnd(10)} 中位 ${median.toFixed(0)}ms（${samples.map((s) => s.toFixed(0)).join(' / ')}ms）`,
  )
  return { median, last }
}

const sizeMb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1)

const path = process.argv[2] ?? fixture()
console.log(`样本 ${path} · ${sizeMb(statSync(path).size)} MB`)
const oldResult = await timeIt('改前算法', 3, oldDerive)
const newResult = await timeIt('改后算法', 3, newDerive)
const oldOut = oldResult.last as { format: string; width: number; bytes: number }[]
const newOut = newResult.last as { format: string; width: number; byteSize: number }[]
console.log(
  '改前产物',
  oldOut.map((v) => `${v.format} ${v.width} ${(v.bytes / 1024).toFixed(0)}KB`).join(' · '),
)
console.log(
  '改后产物',
  newOut.map((v) => `${v.format} ${v.width} ${(v.byteSize / 1024).toFixed(0)}KB`).join(' · '),
)
console.log(`省时 ${Math.round((1 - newResult.median / Math.max(1, oldResult.median)) * 100)}%`)
writeFileSync(
  join(HERE, 'results', `t27-derive-${Date.now()}.json`),
  JSON.stringify(
    {
      file: path,
      sizeBytes: statSync(path).size,
      oldMs: oldResult.median,
      newMs: newResult.median,
      oldVariants: oldOut,
      newVariants: newOut,
    },
    null,
    2,
  ),
)
