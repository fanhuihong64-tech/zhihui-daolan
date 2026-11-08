/**
 * 下载 / 刷新内容的离线场景（不需要 api 与网关）：本地起一个认 Range 的文件服务，用真实内容包走
 * 断点续传 + 退避重试 → 逐文件校验 → 切换；再验逐文件哈希不符拒收、连续无进展放弃，两种失败都保留当前版本。
 *
 *   node tools/device-sim/download-check.ts [--package <zip>]
 *
 * 默认包是安卓测试夹具 android/core/src/test/resources/fixture-v1.zip（打包工具从端到端测试项目真实生成，开发密钥签名）；
 * 信任的公钥取 ZJ_PACKAGE_PUBLIC_KEYS，没配时用终端构建默认的开发公钥。退出码 0 表示全部通过。
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { readStoredZip, SimContentStore, SyncError, trustedKeys } from './content.ts'

/** 终端构建默认信任的开发公钥（android/app/build.gradle.kts DEV_PACKAGE_KEY，keyId ef2bfba6b870c56f） */
const DEV_PUBLIC_KEY = 'Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A='

const arg = (name: string) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const pkgPath =
  arg('--package') ??
  fileURLToPath(new URL('../../../android/core/src/test/resources/fixture-v1.zip', import.meta.url))
const pkg = readFileSync(pkgPath)
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')

function fail(msg: string): never {
  console.error(`✗ ${msg}`)
  process.exit(1)
}
const step = (msg: string) => console.log(`✓ ${msg}`)

// 认单段 Range 的文件服务：每次最多回 CAP 字节（模拟断线续传），failNext 次回 503
const CAP = 4096
const served = new Map<string, Buffer>()
let failNext = 0
const requests: string[] = []
const server = createServer((req, res) => {
  const data = served.get(req.url ?? '')
  const range = req.headers.range
  requests.push(range ?? '')
  if (failNext > 0) {
    failNext--
    res.writeHead(503).end()
    return
  }
  if (!data) {
    res.writeHead(404).end()
    return
  }
  const m = /bytes=(\d+)-(\d*)/.exec(range ?? '')
  const start = m ? Number(m[1]) : 0
  const askedEnd = m?.[2] ? Number(m[2]) : data.length - 1
  if (start >= data.length) {
    res.writeHead(416).end()
    return
  }
  const end = Math.min(askedEnd, start + CAP - 1, data.length - 1)
  res.writeHead(m ? 206 : 200, {
    'content-range': `bytes ${start}-${end}/${data.length}`,
    'content-length': String(end - start + 1),
  })
  res.end(data.subarray(start, end + 1))
})
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const fromEnv = trustedKeys()
const keys = fromEnv.length > 0 ? fromEnv : trustedKeys({ ZJ_PACKAGE_PUBLIC_KEYS: DEV_PUBLIC_KEY })
const entries = readStoredZip(pkg)
const manifest = JSON.parse(entries.get('manifest.json')?.toString() ?? '{}') as {
  contentHash: string
  releaseSeq: number
  files: Array<{ path: string; size: number }>
}

const store = new SimContentStore(keys)
try {
  // 1. 断点续传 + 退避重试 → 逐文件校验 → 切换
  served.set('/full.zip', pkg)
  failNext = 2
  const retries: Array<[number, number]> = []
  const ticks: Array<{ bytes: number; bytesPerSecond: number | null }> = []
  const zip = await store.download(
    { url: `${base}/full.zip`, size: pkg.length, sha256: sha256(pkg) },
    () => {},
    null,
    {
      onRetry: (a, d) => retries.push([a, d]),
      onTick: (t) => ticks.push(t),
      sleep: async () => {},
    },
  )
  if (
    JSON.stringify(retries) !==
    JSON.stringify([
      [1, 1000],
      [2, 2000],
    ])
  )
    fail(`退避应为 1 s、2 s，实际 ${JSON.stringify(retries)}`)
  const ranges = requests.filter((r) => r)
  if (ranges.length < Math.ceil(pkg.length / CAP) + 2) fail(`分段请求数不对：${ranges.length}`)
  if (!ticks.every((t, i) => i === 0 || t.bytes > (ticks[i - 1]?.bytes ?? 0)))
    fail('已下字节没有单调增加')
  step(
    `下载完整包 ${pkg.length} 字节：两次 503 按 1 s、2 s 退避后从断点续传，${ranges.length} 个 Range 请求，${ticks.length} 次进度`,
  )
  store.stage(zip, false, manifest.contentHash)()
  if (store.contentHash !== manifest.contentHash) fail('切换后内容哈希不对')
  step(
    `逐文件校验 ${manifest.files.length} 个文件通过，切换到 v${store.releaseSeq}（${manifest.contentHash.slice(0, 12)}）`,
  )

  // 2. 逐文件哈希不符：包里某个文件在签名后被改了一个字节（整包哈希按下发值对得上）
  const target = manifest.files.find((f) => f.path === 'pois.json') ?? manifest.files[0]
  if (!target) fail('包里没有文件')
  const data = entries.get(target.path)
  if (!data) fail(`包里缺 ${target.path}`)
  const at = data.byteOffset - pkg.byteOffset + Math.floor(data.length / 2)
  const bad = Buffer.from(pkg)
  bad[at] = (bad[at] ?? 0) ^ 0x01
  served.set('/bad.zip', bad)
  const badZip = await store.download(
    { url: `${base}/bad.zip`, size: bad.length, sha256: sha256(bad) },
    () => {},
    null,
  )
  try {
    store.stage(badZip, false, manifest.contentHash)()
    fail('改过的文件应被逐文件校验拒收')
  } catch (e) {
    if (!(e instanceof SyncError) || e.code !== 'HASH_MISMATCH') throw e
  }
  if (store.contentHash !== manifest.contentHash) fail('校验失败后当前版本被动了')
  step(`逐文件哈希不符（${target.path}）→ HASH_MISMATCH，当前版本保持 v${store.releaseSeq}`)

  // 3. 连续没有进展超过上限：放弃，当前版本不动
  failNext = 100
  const giveUp: number[] = []
  try {
    await store.download(
      { url: `${base}/full.zip`, size: pkg.length, sha256: sha256(pkg) },
      () => {},
      null,
      {
        onRetry: (_, d) => giveUp.push(d),
        sleep: async () => {},
      },
    )
    fail('应回 DOWNLOAD_FAILED')
  } catch (e) {
    if (!(e instanceof SyncError) || e.code !== 'DOWNLOAD_FAILED') throw e
  }
  if (JSON.stringify(giveUp) !== JSON.stringify([1000, 2000, 4000]))
    fail(`退避应为 1 s、2 s、4 s，实际 ${giveUp}`)
  if (store.contentHash !== manifest.contentHash) fail('下载失败后当前版本被动了')
  step('连续 3 次无进展（退避 1 s、2 s、4 s）→ DOWNLOAD_FAILED，当前版本保持不变')
} finally {
  server.close()
}
console.log('下载 / 刷新内容离线场景全部通过')
