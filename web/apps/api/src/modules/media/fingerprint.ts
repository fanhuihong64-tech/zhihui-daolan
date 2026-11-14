/**
 * 大文件抽样指纹（T34 P1）：>200MB 的文件浏览器算不动整份 SHA-256，
 * 前端改算「文件名 + 大小 + 修改时间 + 头 / 中 / 尾各 1 MB」，仍是 64 位小写 hex。
 *
 * 指纹借用会话的 sha256 列保存（不加迁移），前 16 位是固定标记：
 * 收尾时据此区分指纹与内容哈希，指纹不做内容哈希比对（大小校验与探测照旧）。
 * 标记与 web/apps/admin/src/upload/resume.ts 的 FINGERPRINT_MARKER 保持一致。
 */
export const FINGERPRINT_MARKER = 'f19e7d2c4b8a6035'

/** 会话里的 sha256 值是不是大文件指纹（而不是内容哈希） */
export function isFingerprint(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(FINGERPRINT_MARKER)
}
