import { randomBytes } from 'node:crypto'
import { pinyinInitial } from './pinyin-initials.js'

/** 兜底随机尾巴用的字母表：小写 base32，不含易混的 0/1 */
const SLUG_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/** 兜底随机尾巴：6 位小写 base32（不含易混的 0/1） */
export function randomSlugTail(length = 6): string {
  const bytes = randomBytes(length)
  let out = ''
  for (const byte of bytes) out += SLUG_ALPHABET[byte & 31]
  return out
}

/**
 * 名称 → 可读编号：中文取拼音首字母，ASCII 字母数字照留，其他字符（符号、空白、生僻字）跳过。
 * 例：「验收视口390客户」→ `yssk390kh`，「韶山红色记忆城」→ `sshsjyc`。
 */
function readable(name: string, limit: number): string {
  let out = ''
  for (const char of name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')) {
    const keep = /[a-z0-9]/i.test(char) ? char : pinyinInitial(char)
    if (keep) out += keep
  }
  return out.slice(0, limit)
}

/**
 * 单位标识（slug）：小写可读编号；一个可读字符都取不到时退回 `c-` + 随机。
 * 符合 `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$`；撞唯一索引由调用方加 `-2`/`-3` 或随机后缀重试。
 */
export function slugFromName(name: string): string {
  return readable(name, 48).toLowerCase() || `c-${randomSlugTail()}`
}

/**
 * 项目短码：大写可读编号，同客户内唯一；取不到时退回 `P-` + 6 位随机。
 * 符合 `^[A-Z0-9-]{2,32}$`。
 */
export function projectCodeFromName(name: string): string {
  const base = readable(name, 32).toUpperCase()
  return base.length >= 2 ? base : `P-${randomSlugTail().toUpperCase()}`
}

/**
 * 撞名后的候选编号：第一次用原名，之后加 `-2`、`-3`……，总长不超过 max。
 * 后缀是唯一性必需的信息，不改变「名称 → 编号」的可读规则。
 */
export function suffixedCode(base: string, index: number, max: number): string {
  if (index <= 1) return base.slice(0, max)
  const suffix = `-${index}`
  const head = base.slice(0, max - suffix.length).replace(/-+$/g, '')
  return `${head}${suffix}`
}
