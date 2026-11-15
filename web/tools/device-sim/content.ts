/**
 * 协议测试客户端的内容同步（M3 I1，docs/内容包格式.md、docs/历史/M3-实施计划.md §3.1）：
 * 收到 updateContent → 选差分（基线 = 当前内容哈希）或完整包 → 带 Range 分段下载（断点续传）→
 * 校验整包 SHA-256 → 读 zip → 验签（Ed25519）→ 差分拼出目标版本 → 逐文件哈希与内容哈希 → 切换 → 回执。
 * 按文档独立实现（不 import 契约与 @zhijing/pack），顺带检验格式文档与服务端实现一致。内容只存在内存里。
 */
import { createHash, createPrivateKey, createPublicKey, verify } from 'node:crypto'

const SPKI = Buffer.from('302a300506032b6570032100', 'hex')
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex')
const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')

interface FileEntry {
  path: string
  sha256: string
  size: number
}
interface Manifest {
  format: string
  formatVersion: number
  releaseSeq: number
  contentHash: string
  keyId: string
  files: FileEntry[]
}
interface Offer {
  url: string
  size: number
  sha256: string
}
export interface UpdateParams {
  releaseId: string
  releaseSeq: number
  contentHash: string
  full: Offer
  deltas: Array<Offer & { baseContentHash: string }>
  switchWhen: 'immediate' | 'idle'
  maxBytesPerSecond: number | null
}

export class SyncError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** 信任的发布公钥：ZJ_PACKAGE_PUBLIC_KEYS（逗号分隔 base64），没有时由 ZJ_PACKAGE_SIGNING_SEED 推出（开发） */
export function trustedKeys(env = process.env): Buffer[] {
  if (env.ZJ_PACKAGE_PUBLIC_KEYS)
    return env.ZJ_PACKAGE_PUBLIC_KEYS.split(',').map((k) => Buffer.from(k.trim(), 'base64'))
  if (env.ZJ_PACKAGE_SIGNING_SEED) {
    const priv = createPrivateKey({
      key: Buffer.concat([PKCS8, Buffer.from(env.ZJ_PACKAGE_SIGNING_SEED, 'base64')]),
      format: 'der',
      type: 'pkcs8',
    })
    const spki = createPublicKey(priv).export({ format: 'der', type: 'spki' })
    return [Buffer.from(spki.subarray(SPKI.length))]
  }
  return []
}

export function readStoredZip(zip: Buffer) {
  const files = new Map<string, Buffer>()
  let at = 0
  while (at + 30 <= zip.length && zip.readUInt32LE(at) === 0x04034b50) {
    if (zip.readUInt16LE(at + 8) !== 0)
      throw new SyncError('FORMAT_UNSUPPORTED', 'zip 条目不是只存储')
    const size = zip.readUInt32LE(at + 18)
    const nameLen = zip.readUInt16LE(at + 26)
    const extraLen = zip.readUInt16LE(at + 28)
    const name = zip.subarray(at + 30, at + 30 + nameLen).toString('utf8')
    const start = at + 30 + nameLen + extraLen
    if (name.startsWith('/') || name.split('/').includes('..'))
      throw new SyncError('PATH_INVALID', `非法路径 ${name}`)
    files.set(name, zip.subarray(start, start + size))
    at = start + size
  }
  return files
}

/** 下载细进度（与终端 ContentSyncProgress 同口径：5 秒滑动窗口算速度，样本不足为 null） */
export interface DownloadTick {
  bytes: number
  total: number
  bytesPerSecond: number | null
  remainingSeconds: number | null
}

export interface DownloadHooks {
  onTick?: (t: DownloadTick) => void
  onRetry?: (attempt: number, delayMs: number, reason: string) => void
  /** 测试注入：等待（默认 setTimeout） */
  sleep?: (ms: number) => Promise<void>
}

/** 失败重试的退避：1 s 起翻倍，单次不超过 30 s；连续 3 次没有进展放弃（同终端 RetryPolicy） */
export const RETRY = { maxFailures: 3, baseMs: 1000, maxMs: 30_000 }
export const retryDelay = (failures: number) =>
  failures <= 0 ? 0 : Math.min(RETRY.maxMs, RETRY.baseMs * 2 ** (failures - 1))

export class SimContentStore {
  contentHash: string | null = null
  releaseSeq: number | null = null
  previous: { hash: string; seq: number; files: Map<string, Buffer> } | null = null
  #files = new Map<string, Buffer>()
  readonly keys: Buffer[]
  constructor(keys: Buffer[]) {
    this.keys = keys
  }

  /** 本地上一槽就是目标版本（回滚）：原地切回，不下载 */
  switchBack(hash: string) {
    if (!this.previous || this.previous.hash !== hash) return false
    const current =
      this.contentHash && this.releaseSeq !== null
        ? { hash: this.contentHash, seq: this.releaseSeq, files: this.#files }
        : null
    this.#files = this.previous.files
    this.contentHash = this.previous.hash
    this.releaseSeq = this.previous.seq
    this.previous = current
    return true
  }

  /**
   * 分段下载（每段一个 Range 请求，失败从已下载处续传，指数退避，连续 3 次没有进展放弃）。onProgress 节流到 5% 或 2 秒；
   * hooks.onTick 每段报一次已下字节、速度与剩余时间，hooks.onRetry 在每次退避前报。
   */
  async download(
    offer: Offer,
    onProgress: (bytes: number) => void,
    maxBps: number | null,
    hooks: DownloadHooks = {},
  ) {
    const sleep = hooks.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    // 每段约 5%；限速时每段不超过 1/4 秒的量，进度更平滑
    let chunk = Math.max(64 * 1024, Math.ceil(offer.size / 20))
    if (maxBps) chunk = Math.max(1024, Math.min(chunk, Math.floor(maxBps / 4)))
    const parts: Buffer[] = []
    let have = 0
    let failures = 0
    let lastPct = -1
    let lastAt = 0
    const samples: Array<[number, number]> = []
    const tick = () => {
      const now = Date.now()
      samples.push([now, have])
      while (samples.length > 2 && now - (samples[0]?.[0] ?? now) > 5000) samples.shift()
      const [t0, b0] = samples[0] ?? [now, have]
      const span = now - t0
      const bps =
        samples.length >= 2 && span >= 500 ? Math.floor(((have - b0) * 1000) / span) : null
      const eta = bps && bps > 0 ? Math.ceil((offer.size - have) / bps) : null
      hooks.onTick?.({ bytes: have, total: offer.size, bytesPerSecond: bps, remainingSeconds: eta })
    }
    while (have < offer.size) {
      const end = Math.min(offer.size, have + chunk) - 1
      const started = Date.now()
      try {
        const res = await fetch(offer.url, { headers: { range: `bytes=${have}-${end}` } })
        if (res.status !== 206 && res.status !== 200) throw new Error(`HTTP ${res.status}`)
        const body = Buffer.from(await res.arrayBuffer())
        // 服务器不认 Range 时回 200 整包：从头算
        if (res.status === 200) {
          parts.length = 0
          have = 0
        }
        parts.push(body)
        have += body.length
        failures = 0
        tick()
      } catch (error) {
        failures += 1
        const reason = (error as Error).message
        if (failures > RETRY.maxFailures)
          throw new SyncError(
            'DOWNLOAD_FAILED',
            `下载失败：${reason}（已重试 ${RETRY.maxFailures} 次）`,
          )
        samples.length = 0
        hooks.onRetry?.(failures, retryDelay(failures), reason)
        await sleep(retryDelay(failures))
        continue
      }
      if (maxBps) {
        const got = parts.at(-1)?.length ?? 0
        const wait = (got / maxBps) * 1000 - (Date.now() - started)
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      }
      const pct = Math.floor((have * 100) / Math.max(1, offer.size))
      if (pct >= lastPct + 5 || Date.now() - lastAt > 2000 || have >= offer.size) {
        lastPct = pct
        lastAt = Date.now()
        onProgress(have)
      }
    }
    const zip = Buffer.concat(parts)
    if (zip.length !== offer.size || sha256(zip) !== offer.sha256)
      throw new SyncError('HASH_MISMATCH', '下载的文件 SHA-256 与要约不一致')
    return zip
  }

  /** 校验并组装目标版本（不切换）；返回切换函数 */
  stage(zip: Buffer, delta: boolean, expectedHash: string) {
    const entries = readStoredZip(zip)
    const manifestBytes = entries.get('manifest.json')
    const sig = entries.get('manifest.sig')
    if (!manifestBytes || !sig)
      throw new SyncError('FILE_MISSING', '缺 manifest.json / manifest.sig')
    const message = Buffer.concat([Buffer.from('zhijing-package-v1\n'), manifestBytes])
    const signature = Buffer.from(sig.toString().trim(), 'base64')
    const manifest = JSON.parse(manifestBytes.toString()) as Manifest
    if (manifest.format !== 'zhijing.package' || manifest.formatVersion !== 1)
      throw new SyncError(
        'FORMAT_UNSUPPORTED',
        `不认识的格式 ${manifest.format} v${manifest.formatVersion}`,
      )
    const key = this.keys.find((k) => sha256(k).slice(0, 16) === manifest.keyId)
    if (!key) throw new SyncError('KEY_UNKNOWN', `不认识的发布密钥 ${manifest.keyId}`)
    const pub = createPublicKey({ key: Buffer.concat([SPKI, key]), format: 'der', type: 'spki' })
    if (signature.length !== 64 || !verify(null, message, pub, signature))
      throw new SyncError('SIGNATURE_INVALID', '签名校验不通过')

    let files: Map<string, Buffer>
    if (delta) {
      const d = JSON.parse(entries.get('delta.json')?.toString() ?? '{}') as {
        baseContentHash: string
        removed: string[]
      }
      if (d.baseContentHash !== this.contentHash)
        throw new SyncError('DELTA_BASE_MISMATCH', '差分基线与当前版本不符')
      files = new Map(this.#files)
      for (const p of d.removed) files.delete(p)
      for (const [p, data] of entries) if (p !== 'delta.json') files.set(p, data)
    } else files = entries
    for (const f of manifest.files) {
      const data = files.get(f.path)
      if (!data) throw new SyncError('FILE_MISSING', `缺文件 ${f.path}`)
      if (data.length !== f.size || sha256(data) !== f.sha256)
        throw new SyncError('HASH_MISMATCH', `文件 ${f.path} 哈希不对`)
    }
    const lines = [...manifest.files]
      .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
      .map((f) => `${f.path}\t${f.sha256}\t${f.size}\n`)
      .join('')
    if (sha256(lines) !== manifest.contentHash || manifest.contentHash !== expectedHash)
      throw new SyncError('HASH_MISMATCH', '内容哈希与要约不一致')
    const keep = new Map<string, Buffer>()
    for (const f of manifest.files) keep.set(f.path, files.get(f.path) as Buffer)
    keep.set('manifest.json', manifestBytes)
    keep.set('manifest.sig', sig)
    return () => {
      if (this.contentHash && this.releaseSeq !== null)
        this.previous = { hash: this.contentHash, seq: this.releaseSeq, files: this.#files }
      this.#files = keep
      this.contentHash = manifest.contentHash
      this.releaseSeq = manifest.releaseSeq
    }
  }
}
