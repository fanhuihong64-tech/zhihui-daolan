/**
 * 版本号（ZJ 系列，2026-11-12 定版，口径见 docs/版本与发布规范.md）：
 * - 对外显示一律「ZJ主.次」，紧急修补加第三位「ZJ主.次.修补」（ZJ1.0、ZJ1.1、ZJ1.0.1）；
 * - 内部仍用语义化版本（1.0.0 / 1.1.0 / 1.0.1），git 标签 v1.0.0；
 * - 后台与安卓同一次发布共用一个号；
 * - ZJ 系列从 1.0.0 起算：0.x 是之前的老版本，照原样显示（0.8.0），绝不写成 ZJ0.8。
 */

export interface ParsedSemver {
  major: number
  minor: number
  patch: number
}

/** 解析语义化版本（容忍前缀 v 与两位写法 1.0）；解析不了返回 null */
export function parseSemver(raw: string | null | undefined): ParsedSemver | null {
  if (!raw) return null
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(raw.trim())
  if (!m) return null
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3] ?? 0) }
}

/**
 * 显示用版本：新号（主版本 ≥ 1）→ ZJ 格式（修补为 0 时省略第三位）；
 * 老号（0.x）→ 补齐三位的原样语义化串；空值 / 非法串 → null（调用方兜底）。
 * 带 -dev 后缀的是未发版构建（构建未注入版本时的回退值），后缀原样保留：
 * 1.0.0-dev → ZJ1.0-dev，免得本地/CI 构建被误认成正式版（R8 返工）。
 */
export function formatZjVersion(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  const dev = trimmed.endsWith('-dev')
  const v = parseSemver(dev ? trimmed.slice(0, -'-dev'.length) : trimmed)
  if (!v) return null
  const base =
    v.major === 0
      ? `${v.major}.${v.minor}.${v.patch}`
      : v.patch > 0
        ? `ZJ${v.major}.${v.minor}.${v.patch}`
        : `ZJ${v.major}.${v.minor}`
  return dev ? `${base}-dev` : base
}

/**
 * 安卓 versionCode = 主×1000000 + 次×10000 + 修补×100 + 构建序号（0–99）。
 * 1.0.0 的首个构建为 1000000，必须大于 0.8.0 时代的 800662，否则终端装不上。
 * 任一段超界（次/修补 > 99、构建序号不在 0–99）返回 null，防静默进位串号。
 */
export function androidVersionCode(v: ParsedSemver, buildSeq: number): number | null {
  if (v.minor > 99 || v.patch > 99 || buildSeq < 0 || buildSeq > 99) return null
  return v.major * 1_000_000 + v.minor * 10_000 + v.patch * 100 + buildSeq
}
