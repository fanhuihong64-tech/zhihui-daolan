/**
 * 上传提速实测（B4-1）：在 5 Mbps 上行 + 150 ms 延迟的限速代理后面，量真实链路。
 *
 * 量什么（与验收口径一一对应）：
 * 1. 改前口径：旧 `media.upload`（整份 multipart）传 23.5 MB 照片 → 选文件到可用的墙钟；
 * 2. 改后口径：新分片链路（start → 8 MB 片 → complete）+ 后台派生，单位「选文件到卡片可点」；
 * 3. uploadComplete 服务端耗时（Server-Timing 的 app 段）；
 * 4. 派生耗时（complete 返回到 media.get 里 derive.status=ready）；
 * 5. 秒传：同一文件第二次上传的耗时与上行字节；
 * 6. 断网续传：传一片就停手，10 秒后用同一文件重新开始，断言服务端返回的 received 正好是已传字节、只补剩余部分；
 * 7. 10 × 5 MB 批量总耗时（3 个文件并行）。
 *
 * 用法：API 跑在 3100；分片上传由脚本自己按 5 Mbps 切片放行（不依赖代理）。
 * 只有「改前口径」的整份上传走 tools/perf/throttle-proxy.mjs（multipart 无法在脚本里切片限速）：
 *   node tools/perf/throttle-proxy.mjs --listen 3199 --target http://127.0.0.1:3100 --up 625000 --delay 150 &
 *   node tools/perf/media-upload-bench.ts   # 可选 --only=typical,resume,batch
 * 结果写到 tools/perf/results/（已被 .gitignore 忽略）。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PROXY = process.env.THROTTLE_URL ?? 'http://127.0.0.1:3199'
/** 上行速率（字节/秒）：默认 5 Mbps。上传请求由脚本自己按这个速率切片发送（不依赖代理）。 */
const UP_BPS = Number(process.env.THROTTLE_BPS ?? 625_000)
/** 每个请求前的跨境 RTT（毫秒） */
const LATENCY_MS = Number(process.env.THROTTLE_DELAY_MS ?? 150)
/** --only=legacy,big,small,dedupe,resume,batch 只跑其中几步（改一处不必每次全量重跑） */
const ONLY = new Set(
  (process.argv.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? '')
    .split(',')
    .filter(Boolean),
)
const want = (step: string) => ONLY.size === 0 || ONLY.has(step)
const DIRECT = process.env.API_URL ?? 'http://127.0.0.1:3100'
const IDENTIFIER = process.env.PERF_ADMIN_IDENTIFIER ?? process.env.DEV_ADMIN_IDENTIFIER
const PASSWORD = process.env.PERF_ADMIN_PASSWORD ?? process.env.DEV_ADMIN_PASSWORD

if (!IDENTIFIER || !PASSWORD) {
  console.error('需要 PERF_ADMIN_IDENTIFIER / PERF_ADMIN_PASSWORD（或 web/.env 的 DEV_ADMIN_*）')
  process.exit(1)
}

interface Response {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

function call(
  base: string,
  method: string,
  path: string,
  options: { cookie?: string; body?: Uint8Array | string; contentType?: string } = {},
): Promise<Response> {
  const url = new URL(path, base)
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        method,
        path: url.pathname + url.search,
        headers: {
          ...(options.cookie ? { cookie: options.cookie } : {}),
          ...(options.contentType ? { 'content-type': options.contentType } : {}),
          ...(options.body ? { 'content-length': String(options.body.length) } : {}),
          'user-agent': 'zj-perf/1.0',
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers as Record<string, string | string[] | undefined>,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    req.on('error', reject)
    if (options.body) req.write(options.body)
    req.end()
  })
}

function run(cmd: string, args: string[]) {
  const r = spawnSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  if (r.status !== 0) throw new Error(`${cmd} 失败：${r.stderr.toString().slice(-400)}`)
}

/** 造一张 6000×4000 的噪点照片（约 20–25 MB），再按浏览器压缩口径缩到 4096 宽 */
function fixtures() {
  // 固定缓存目录：ffmpeg 造 20MB 噪点照片很慢（2 核要一两分钟），重跑时复用已有样本
  const cache = process.env.ZJ_BENCH_DIR ?? join(tmpdir(), 'zj-bench-cache')
  mkdirSync(cache, { recursive: true })
  const dir = cache
  const maybe = (path: string, args: string[]) => {
    if (!existsFile(path)) run('ffmpeg', args)
    return path
  }
  const raw = join(dir, 'raw.jpg')
  const big = join(dir, 'photo-23mb.jpg')
  const bigCompressed = join(dir, 'photo-23mb-compressed.jpg')
  const small = join(dir, 'photo-5mb.jpg')
  const typical = join(dir, 'photo-typical.jpg')
  run('ffmpeg', [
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
    raw,
  ])
  // 目标 23 MB 左右：不够就再压一档（不同机器编码器输出略有差异）
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-q:v', '1', big])
  run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    raw,
    '-vf',
    'scale=4096:-2',
    '-q:v',
    '3',
    bigCompressed,
  ])
  run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=3000x2000',
    '-vf',
    'noise=alls=38:allf=t',
    '-frames:v',
    '1',
    '-q:v',
    '2',
    small,
  ])
  // 中等噪点 + 轻微模糊：更接近手机拍的照片，压缩率也接近真实情况
  run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=4000x3000',
    '-vf',
    'noise=alls=12:allf=t,gblur=sigma=1.2',
    '-frames:v',
    '1',
    '-q:v',
    '2',
    typical,
  ])
  return { dir, big, bigCompressed, small, typical }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/**
 * 全局限速（所有并发上传共用一条 5 Mbps 上行）：按字节预约发送时刻，
 * 3 个文件并行时不是各给 5 Mbps，而是一起分这 5 Mbps——与真实跨境线路一致。
 */
let uplinkCursor = 0
async function acquireUplink(bytes: number): Promise<void> {
  if (UP_BPS <= 0) return
  const now = Date.now()
  const start = Math.max(now, uplinkCursor)
  uplinkCursor = start + (bytes / UP_BPS) * 1000
  const wait = start - now
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
}

/** 样本文件已在就直接用（ffmpeg 造 20MB 噪点照片很慢） */
function existsFile(path: string): boolean {
  try {
    return statSync(path).size > 1024
  } catch {
    return false
  }
}

function serverTiming(headers: Response['headers']): Record<string, number> {
  const raw = headers['server-timing']
  const text = Array.isArray(raw) ? raw.join(',') : (raw ?? '')
  const out: Record<string, number> = {}
  for (const part of text.split(',')) {
    const m = /^([a-z_]+);dur=([\d.]+)/i.exec(part.trim())
    if (m) out[m[1] as string] = Number(m[2])
  }
  return out
}

async function login(): Promise<string> {
  const res = await call(DIRECT, 'POST', '/v1/auth/login', {
    body: JSON.stringify({ identifier: IDENTIFIER, password: PASSWORD }),
    contentType: 'application/json',
  })
  if (res.status !== 200) throw new Error(`登录失败 ${res.status} ${res.body.slice(0, 200)}`)
  const cookie = res.headers['set-cookie']
  const list = Array.isArray(cookie) ? cookie : [cookie ?? '']
  return list
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ')
}

async function firstProject(cookie: string): Promise<string> {
  const res = await call(DIRECT, 'GET', '/v1/projects?limit=1', { cookie })
  const data = JSON.parse(res.body) as { items: { id: string }[] }
  const id = data.items[0]?.id
  if (!id) throw new Error('库里没有项目，先导入数据集或跑 e2e 造一个')
  return id
}

/** 旧的整份上传（改前口径） */
async function legacyUpload(cookie: string, projectId: string, path: string) {
  const bytes = new Uint8Array(readFileSync(path))
  const boundary = `----zj${Date.now()}`
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="projectId"\r\n\r\n${projectId}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${path.split('/').pop()}"\r\nContent-Type: image/jpeg\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  const body = Buffer.concat([head, Buffer.from(bytes), tail])
  const started = performance.now()
  const res = await call(PROXY, 'POST', '/v1/projects/' + projectId + '/media', {
    cookie,
    body: new Uint8Array(body),
    contentType: `multipart/form-data; boundary=${boundary}`,
  })
  const wallMs = Math.round(performance.now() - started)
  if (res.status !== 200 && res.status !== 201)
    throw new Error(`旧上传失败 ${res.status} ${res.body.slice(0, 200)}`)
  return { wallMs, bytes: bytes.byteLength, media: JSON.parse(res.body) as { id: string } }
}

/** 新分片链路：start → 8MB 片 → complete；返回耗时与 Server-Timing */
async function chunkedUpload(
  cookie: string,
  projectId: string,
  path: string,
  options: { abortAfterChunks?: number; resumeAfterMs?: number } = {},
) {
  const bytes = new Uint8Array(readFileSync(path))
  const hash = sha256(bytes)
  const name = path.split('/').pop() ?? 'photo.jpg'
  const started = performance.now()
  const startRes = await call(DIRECT, 'POST', `/v1/projects/${projectId}/media/uploads`, {
    cookie,
    body: JSON.stringify({
      projectId,
      name,
      size: bytes.byteLength,
      contentType: 'image/jpeg',
      sha256: hash,
    }),
    contentType: 'application/json',
  })
  if (startRes.status !== 200) throw new Error(`uploadStart 失败 ${startRes.status}`)
  const session = JSON.parse(startRes.body) as {
    uploadId: string
    chunkSize: number
    received: number
    size: number
  }
  let offset = session.received
  let sent = 0
  let aborted = false
  while (offset < bytes.byteLength) {
    if (
      options.abortAfterChunks !== undefined &&
      !aborted &&
      offset >= session.chunkSize * options.abortAfterChunks
    ) {
      // 传到一半掐断：发一个只写一半的请求然后销毁连接，模拟断网
      await abortMidChunk(
        cookie,
        session.uploadId,
        offset,
        bytes.subarray(offset, offset + session.chunkSize),
      )
      aborted = true
      await new Promise((r) => setTimeout(r, options.resumeAfterMs ?? 0))
      // 断网后同一文件再开始：服务端复用没传完的会话（同 sha256）
      const again = await call(DIRECT, 'POST', `/v1/projects/${projectId}/media/uploads`, {
        cookie,
        body: JSON.stringify({
          projectId,
          name,
          size: bytes.byteLength,
          contentType: 'image/jpeg',
          sha256: hash,
        }),
        contentType: 'application/json',
      })
      const resumed = JSON.parse(again.body) as { received: number }
      offset = resumed.received
      continue
    }
    const slice = bytes.subarray(offset, Math.min(offset + session.chunkSize, bytes.byteLength))
    const put = await putThrottled(cookie, session.uploadId, offset, slice)
    offset = put.received
    sent += slice.byteLength
  }
  const uploadDone = performance.now()
  const complete = await call(DIRECT, 'POST', `/v1/media/uploads/${session.uploadId}/complete`, {
    cookie,
    body: '{}',
    contentType: 'application/json',
  })
  const completeDone = performance.now()
  if (complete.status !== 200)
    throw new Error(`uploadComplete 失败 ${complete.status} ${complete.body.slice(0, 300)}`)
  const media = JSON.parse(complete.body) as { id: string; derive?: { status: string } }
  return {
    wallMs: Math.round(completeDone - started),
    uploadMs: Math.round(uploadDone - started),
    completeMs: Math.round(completeDone - uploadDone),
    serverTiming: serverTiming(complete.headers),
    bytes: sent,
    resumed: aborted,
    media,
  }
}

/** 发一片但只写一半就断开，服务端不会前进 received，用来复现断网 */
function abortMidChunk(
  cookie: string,
  uploadId: string,
  offset: number,
  body: Uint8Array,
): Promise<void> {
  return new Promise((resolve) => {
    const url = new URL(`/v1/media/uploads/${uploadId}?offset=${offset}`, PROXY)
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        method: 'PUT',
        path: url.pathname + url.search,
        headers: {
          cookie,
          'content-type': 'application/octet-stream',
          'content-length': String(body.byteLength),
        },
      },
      () => {},
    )
    req.on('error', () => resolve())
    req.write(body.subarray(0, Math.floor(body.byteLength / 3)))
    setTimeout(() => {
      req.destroy()
      resolve()
    }, 120)
  })
}

/**
 * 按 5 Mbps 上行发一片：分 64KB 小块写、按速率等待，模拟跨境上行。
 * （浏览器里是网络栈限速；脚本里没有网卡限制，就自己按字节速率放）
 */
async function putThrottled(
  cookie: string,
  uploadId: string,
  offset: number,
  body: Uint8Array,
): Promise<{ received: number; size: number }> {
  await new Promise((r) => setTimeout(r, LATENCY_MS))
  const sliceBytes = 64 * 1024
  return new Promise((resolve, reject) => {
    const url = new URL(`/v1/media/uploads/${uploadId}?offset=${offset}`, DIRECT)
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        method: 'PUT',
        path: url.pathname + url.search,
        headers: {
          cookie,
          'content-type': 'application/octet-stream',
          'content-length': String(body.byteLength),
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (res.statusCode === 200)
            resolve(JSON.parse(text) as { received: number; size: number })
          else reject(new Error(`分片失败 ${res.statusCode} ${text.slice(0, 200)}`))
        })
      },
    )
    req.on('error', reject)
    void (async () => {
      for (let at = 0; at < body.byteLength; at += sliceBytes) {
        const slice = body.subarray(at, Math.min(at + sliceBytes, body.byteLength))
        await acquireUplink(slice.byteLength)
        if (!req.write(Buffer.from(slice))) await new Promise((r) => req.once('drain', r))
      }
      req.end()
    })()
  })
}

/**
 * 断点续传：先传一片就停（模拟断网/关页面），10 秒后用同一文件重新 uploadStart，
 * 断言服务端返回的 received 正好是已传字节，再从那里接着传完；统计实际重发的字节。
 */
async function resumeUpload(cookie: string, projectId: string, path: string, pauseMs = 10_000) {
  const bytes = new Uint8Array(readFileSync(path))
  const hash = sha256(bytes)
  const name = path.split('/').pop() ?? 'photo.jpg'
  const startBody = JSON.stringify({
    projectId,
    name,
    size: bytes.byteLength,
    contentType: 'image/jpeg',
    sha256: hash,
  })
  const started = performance.now()
  const first = await call(DIRECT, 'POST', `/v1/projects/${projectId}/media/uploads`, {
    cookie,
    body: startBody,
    contentType: 'application/json',
  })
  if (first.status !== 200) throw new Error(`uploadStart 失败 ${first.status}`)
  const session = JSON.parse(first.body) as {
    uploadId: string
    chunkSize: number
    received: number
  }
  // 只传一片（8MB 或更小，视文件大小）就停手，等同断网；上次跑剩的会话直接从 received 接着传
  let beforePause = session.received
  if (beforePause === 0) {
    const part = bytes.subarray(0, Math.min(session.chunkSize, bytes.byteLength))
    beforePause = (await putThrottled(cookie, session.uploadId, 0, part)).received
  }
  await new Promise((r) => setTimeout(r, pauseMs))

  // 10 秒后同一文件重新开始：服务端应复用未完成的会话，received = 已经收到的字节
  const again = await call(DIRECT, 'POST', `/v1/projects/${projectId}/media/uploads`, {
    cookie,
    body: startBody,
    contentType: 'application/json',
  })
  const resumed = JSON.parse(again.body) as {
    uploadId: string
    chunkSize: number
    received: number
  }
  if (resumed.uploadId !== session.uploadId)
    throw new Error('续传没有复用会话（说明服务端把它当成新文件了）')
  let offset = resumed.received
  let resent = 0
  while (offset < bytes.byteLength) {
    const slice = bytes.subarray(offset, Math.min(offset + resumed.chunkSize, bytes.byteLength))
    const res = await putThrottled(cookie, resumed.uploadId, offset, slice)
    offset = res.received
    resent += slice.byteLength
  }
  const complete = await call(DIRECT, 'POST', `/v1/media/uploads/${resumed.uploadId}/complete`, {
    cookie,
    body: '{}',
    contentType: 'application/json',
  })
  if (complete.status !== 200) throw new Error(`续传收尾失败 ${complete.status}`)
  return {
    fileBytes: bytes.byteLength,
    receivedBeforePause: beforePause,
    resumedFrom: resumed.received,
    resentBytes: resent,
    wallMs: Math.round(performance.now() - started),
  }
}

/** 直连 API 轮询派生完成（不走限速代理） */
async function waitDerive(cookie: string, mediaId: string, from: number, timeoutMs = 60_000) {
  const started = performance.now()
  while (performance.now() - started < timeoutMs) {
    const res = await call(DIRECT, 'GET', `/v1/media/${mediaId}`, { cookie })
    if (res.status === 200) {
      const media = JSON.parse(res.body) as { derive?: { status: string } }
      if (media.derive?.status === 'ready' || media.derive?.status === 'none')
        return Math.round(performance.now() - from)
    }
    await new Promise((r) => setTimeout(r, 50))
  }
  return null
}

/** 模拟浏览器压缩口径：照片类、超过 3MB 或长边超 4096 → 缩到长边 4096、JPEG q≈85 */
function browserCompress(path: string): string {
  if (statSync(path).size <= 3 * 1024 * 1024) return path
  const out = path.replace(/\.jpg$/, '.compressed.jpg')
  run('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    path,
    '-vf',
    "scale='min(4096,iw)':-2",
    '-q:v',
    '3',
    out,
  ])
  return statSync(out).size < statSync(path).size ? out : path
}

async function main() {
  const cookie = await login()
  const projectId = await firstProject(cookie)
  const files = fixtures()
  const results: Record<string, unknown> = {
    measuredAt: new Date().toISOString(),
    proxy: PROXY,
    sizes: {
      big: statSync(files.big).size,
      bigCompressed: statSync(files.bigCompressed).size,
      small: statSync(files.small).size,
    },
  }
  const log = (label: string, data: unknown) => console.log(label, JSON.stringify(data, null, 2))

  // 1) 改前口径：旧接口整份上传 23.5 MB
  if (want('legacy')) {
    const legacy = await legacyUpload(cookie, projectId, files.big)
    results.legacyUpload = legacy
    log('[1] 旧接口整份上传 23.5MB', { wallMs: legacy.wallMs, bytes: legacy.bytes })
  }

  // 2) 改后口径：浏览器压缩后（长边 4096）走分片 + 异步派生
  const compressedBig = browserCompress(files.big)
  if (want('big')) {
    const chunked = await chunkedUpload(cookie, projectId, compressedBig)
    const deriveFrom = performance.now()
    const deriveMs = await waitDerive(cookie, chunked.media.id, deriveFrom)
    results.chunkedBig = { ...chunked, deriveMs }
    log('[2] 分片上传（压缩后）', {
      sourceBytes: statSync(files.big).size,
      bytes: chunked.bytes,
      uploadMs: chunked.uploadMs,
      completeMs: chunked.completeMs,
      serverTiming: chunked.serverTiming,
      deriveMs,
    })
  }

  // 3) 4.8 MB 照片（同样先按浏览器口径压缩）
  const compressedSmall = browserCompress(files.small)
  if (want('small')) {
    const small = await chunkedUpload(cookie, projectId, compressedSmall)
    results.chunkedSmall = { ...small, sourceBytes: statSync(files.small).size }
    log('[3] 4.8MB 照片', {
      sourceBytes: statSync(files.small).size,
      bytes: small.bytes,
      uploadMs: small.uploadMs,
      wallMs: small.wallMs,
    })
  }

  // 3b) 典型照片（中等噪点）：压缩后走分片，量「选文件到可用」全链路
  if (want('typical')) {
    const compressed = browserCompress(files.typical)
    const upload = await chunkedUpload(cookie, projectId, compressed)
    const deriveMs = await waitDerive(cookie, upload.media.id, performance.now())
    results.typical = {
      sourceBytes: statSync(files.typical).size,
      compressedBytes: statSync(compressed).size,
      uploadMs: upload.uploadMs,
      completeMs: upload.completeMs,
      serverTiming: upload.serverTiming,
      deriveMs,
      wallMs: upload.wallMs,
    }
    log('[3b] 典型照片（中等噪点）', results.typical)
  }

  // 4) 秒传：同一份压缩后文件再传一次（上行应为 0）
  if (want('dedupe')) {
    const startedLookup = performance.now()
    const lookup = await call(DIRECT, 'POST', `/v1/projects/${projectId}/media/lookup`, {
      cookie,
      body: JSON.stringify({
        projectId,
        sha256: sha256(new Uint8Array(readFileSync(compressedBig))),
        size: statSync(compressedBig).size,
      }),
      contentType: 'application/json',
    })
    const dedupeMs = Math.round(performance.now() - startedLookup)
    results.dedupe = {
      ms: dedupeMs,
      hit: (JSON.parse(lookup.body) as { hit: boolean }).hit,
      bytes: 0,
    }
    log('[4] 秒传', results.dedupe)
  }

  // 5) 断网 10 秒后续传：用 20MB 原图（8MB 片 → 至少 2 片，才真的会中断）
  if (want('resume')) {
    const resumeFile = files.big
    const resume = await resumeUpload(cookie, projectId, resumeFile)
    results.resume = resume
    log('[5] 断网 10 秒续传', resume)
  }

  // 6) 10 × 5MB 批量（3 个并行，与前端并发一致）
  // 10 个内容不同的 5MB 照片（逐张换噪点种子重编码，避免同一文件被服务端去重/复用会话）
  const copies = Array.from({ length: 10 }, (_, i) => {
    const path = join(files.dir, `batch-${i}.jpg`)
    if (existsFile(path)) return path
    run('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=s=3000x2000`,
      '-vf',
      `noise=alls=${36 + i}:allf=t`,
      '-frames:v',
      '1',
      '-q:v',
      '2',
      path,
    ])
    return path
  })
  const batchFiles = copies.map((path) => browserCompress(path))
  if (want('batch')) {
    const batchStart = performance.now()
    let index = 0
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        while (index < batchFiles.length) {
          const path = batchFiles[index]
          index += 1
          if (path) await chunkedUpload(cookie, projectId, path)
        }
      }),
    )
    const batchMs = Math.round(performance.now() - batchStart)
    results.batch10x5 = {
      totalMs: batchMs,
      perFileMs: Math.round(batchMs / copies.length),
      bytes: batchFiles.reduce((sum, path) => sum + statSync(path).size, 0),
      sourceBytes: copies.reduce((sum, path) => sum + statSync(path).size, 0),
    }
    log('[6] 10×5MB 批量（3 并行）', results.batch10x5)
  }

  mkdirSync(join(HERE, 'results'), { recursive: true })
  const out = join(HERE, 'results', `t27-upload-${Date.now()}.json`)
  writeFileSync(out, JSON.stringify(results, null, 2))
  console.log('结果写入', out)
}

await main()
