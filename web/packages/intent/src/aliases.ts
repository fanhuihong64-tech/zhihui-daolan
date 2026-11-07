/**
 * 设备的口头叫法：现场常按编号叫设备（「3 号机」「03 号屏」），名称里带编号时补出这些别名，
 * ⌘K 里说「重启 3 号设备」就能找到「游客中心 03」。只取名称里最后一串数字（序号通常在最后）。
 */
export function deviceNumberAliases(name: string): string[] {
  const runs = name.match(/\d+/g)
  const raw = runs?.[runs.length - 1]
  if (!raw) return []
  const n = String(Number(raw))
  const forms = new Set<string>()
  for (const num of new Set([n, raw])) {
    for (const suffix of ['号', '号设备', '号机', '号屏', '号终端']) forms.add(`${num}${suffix}`)
  }
  return [...forms]
}
