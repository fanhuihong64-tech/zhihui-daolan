/**
 * 大文件指纹与「未传完」本地记录（T34 P1）。
 *
 * >200MB 的文件浏览器算不动整份 SHA-256（要么卡死，要么把整份读进内存），
 * 所以换一个只读约 3 MB 的指纹：文件名 + 大小 + 修改时间 + 头 / 中 / 尾各抽 1 MB。
 * 同一个文件稳定，改到抽样段或换文件都会变；只比对内容采样，不读整份文件。
 *
 * 指纹是 64 位小写 hex（服务端会话的 sha256 列有同样格式的校验），前 16 位是固定标记，
 * 服务端据此区分「内容哈希」与「指纹」，收尾时对指纹不做内容哈希比对。
 *
 * 未完成的会话存在 localStorage：刷新后上传面板能把它恢复成一条「未传完」的暂停条，
 * 用户重新选同一个文件就从服务端已收到的位置接着传。
 */

/** 指纹标记（16 位 hex，仍在 sha256 列的格式约束内）；与 api 模块 media/fingerprint.ts 保持一致 */
export const FINGERPRINT_MARKER = 'f19e7d2c4b8a6035'
/** 每段采样大小：头 / 中 / 尾各 1 MB */
export const FINGERPRINT_SAMPLE_BYTES = 1024 * 1024
/** 本地记录键（版本化，格式变了直接换键，不读旧数据） */
export const PENDING_KEY = 'zj.upload.pending.v1'
const HEADER_TAG = 'zhijing-file-fingerprint-v1'

export function isFingerprint(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(FINGERPRINT_MARKER)
}

export interface SampleRange {
  start: number
  end: number
}

/** 抽样区间：头、中、尾；文件不到三片就不重复抽（宁可短一点，也不重复读同一段） */
export function fingerprintRanges(size: number, sample = FINGERPRINT_SAMPLE_BYTES): SampleRange[] {
  if (size <= 0 || sample <= 0) return []
  if (size <= sample * 3) return [{ start: 0, end: size }]
  const middleStart = Math.floor((size - sample) / 2)
  return [
    { start: 0, end: sample },
    { start: middleStart, end: middleStart + sample },
    { start: size - sample, end: size },
  ]
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 大文件指纹：只读抽样段（≤3 MB）算 SHA-256，不整份读进内存。
 * 环境没有 SubtleCrypto（非安全上下文）时返回 null：退回「不续传」的普通上传。
 */
export async function fingerprintFile(
  file: File,
  subtle: SubtleCrypto | null = globalThis.crypto?.subtle ?? null,
): Promise<string | null> {
  if (!subtle) return null
  const ranges = fingerprintRanges(file.size)
  if (ranges.length === 0) return null
  const header = new TextEncoder().encode(
    [
      HEADER_TAG,
      file.name,
      String(file.size),
      String(file.lastModified),
      ...ranges.map((r) => `${r.start}-${r.end}`),
    ].join('\n'),
  )
  const samples = await Promise.all(
    ranges.map(
      async (range) => new Uint8Array(await file.slice(range.start, range.end).arrayBuffer()),
    ),
  )
  const total = samples.reduce((sum, sample) => sum + sample.byteLength, header.byteLength)
  const buffer = new Uint8Array(total)
  buffer.set(header, 0)
  let at = header.byteLength
  for (const sample of samples) {
    buffer.set(sample, at)
    at += sample.byteLength
  }
  const digest = await subtle.digest('SHA-256', buffer)
  // 标记放在前 16 位，后半段沿用摘要：仍然是 64 位 hex
  return FINGERPRINT_MARKER + toHex(new Uint8Array(digest)).slice(FINGERPRINT_MARKER.length)
}

/** 一条没传完的上传（刷新后恢复用） */
export interface PendingUpload {
  /** 服务端会话 id */
  uploadId: string
  projectId: string
  /** 上传文件（压缩后）的指纹 */
  fingerprint: string
  /** 上传用的文件名（压缩后；服务端按它匹配会话） */
  name: string
  contentType: string
  /** 上传字节数（压缩后） */
  size: number
  /** 上次记下的已传字节（服务端为准，这里只用于恢复进度条与判断会话是否被清） */
  received: number
  /** 用户选的原文件名与大小（面板显示、提示用） */
  originalName: string
  originalSize: number
  tags?: string[] | undefined
  keepOriginal: boolean
  updatedAt: number
}

export interface PendingStore {
  list(): PendingUpload[]
  save(record: PendingUpload): void
  remove(uploadId: string): void
}

function isPendingUpload(value: unknown): value is PendingUpload {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.uploadId === 'string' &&
    typeof record.projectId === 'string' &&
    typeof record.fingerprint === 'string' &&
    isFingerprint(record.fingerprint) &&
    typeof record.name === 'string' &&
    typeof record.contentType === 'string' &&
    typeof record.size === 'number' &&
    record.size > 0 &&
    typeof record.received === 'number' &&
    record.received >= 0 &&
    typeof record.originalName === 'string' &&
    typeof record.originalSize === 'number' &&
    typeof record.keepOriginal === 'boolean' &&
    typeof record.updatedAt === 'number' &&
    (record.tags === undefined ||
      (Array.isArray(record.tags) && record.tags.every((tag) => typeof tag === 'string')))
  )
}

/**
 * localStorage 实现：读的时候逐条校验，坏数据丢掉（换浏览器、手动改坏都不至于让面板崩）。
 * 同一个会话只留一条；记录数量封顶 20，避免长期积压。
 */
export function browserPendingStore(
  storage: Storage | undefined = globalThis.localStorage,
): PendingStore {
  const read = (): PendingUpload[] => {
    if (!storage) return []
    try {
      const raw = storage.getItem(PENDING_KEY)
      if (!raw) return []
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      return parsed.filter(isPendingUpload).slice(0, 20)
    } catch {
      return []
    }
  }
  const write = (records: PendingUpload[]) => {
    if (!storage) return
    try {
      storage.setItem(PENDING_KEY, JSON.stringify(records.slice(0, 20)))
    } catch {
      // 隐私模式 / 配额满：记不住就不记，上传本身不受影响
    }
  }
  return {
    list: read,
    save(record) {
      write([record, ...read().filter((item) => item.uploadId !== record.uploadId)])
    },
    remove(uploadId) {
      write(read().filter((item) => item.uploadId !== uploadId))
    },
  }
}
