/**
 * 终端上报的内容版本。真机心跳是「v<序号> <内容哈希前 12 位>」；测试终端、旧终端
 * 可能只报序号（v2 / 2），或用 +、- 连接哈希（v2+<哈希>）。后台一律按这里解析，
 * 免得同一台设备在不同页面被认成不同版本。
 */
export interface ContentVersion {
  /** 内容版本序号（v2 → 2） */
  seq: number
  /** 上报的内容哈希（可能只有前几位）；没报哈希为 null */
  hash: string | null
  /** 终端原样上报的字符串（已去首尾空白） */
  raw: string
}

// 序号可带 v 前缀；哈希只在有分隔符（空白、+、-）时才算，长度沿用现有 6–64 位
const CONTENT_VERSION = /^v?(\d+)(?:[\s+-]+([0-9a-f]{6,64}))?$/i

/** 解析终端上报的内容版本；认不出来（空值、乱码、序号为 0）返回 null */
export function parseContentVersion(value: string | null | undefined): ContentVersion | null {
  if (!value) return null
  const raw = value.trim()
  if (!raw) return null
  const m = CONTENT_VERSION.exec(raw)
  if (!m) return null
  const seq = Number(m[1])
  // 序号是正整数且落在常规范围内；纯数字的旧时间戳（14 位）不能误当成序号
  if (!Number.isSafeInteger(seq) || seq < 1 || seq > 0x7fffffff) return null
  return { seq, hash: m[2]?.toLowerCase() ?? null, raw }
}

/**
 * 终端当前内容是否就是期望版本：序号必须一致；报了哈希时，期望哈希要以它开头
 * （真机只报前 12 位）。任一方未知返回 null，调用方据此显示「版本未知」。
 */
export function contentVersionMatches(
  reported: ContentVersion | null,
  desired: { releaseSeq: number; contentHash: string | null | undefined },
): boolean | null {
  if (!reported) return null
  if (reported.seq !== desired.releaseSeq) return false
  if (!reported.hash) return true
  if (!desired.contentHash) return null
  return desired.contentHash.toLowerCase().startsWith(reported.hash)
}
