/**
 * UUIDv7（RFC 9562）：前 48 位为毫秒时间戳，按时间有序，对 B-Tree 索引友好。
 *
 * 同一毫秒内用 rand_a 的 12 位作单调计数器（RFC 9562 §6.2 方法 1），
 * 保证同一进程内连续生成的 ID 严格递增；计数器溢出时借用下一毫秒。
 */

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const MAX_COUNTER = 0xfff

let lastTimestamp = -1
let counter = 0

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  globalThis.crypto.getRandomValues(bytes)
  return bytes
}

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0')
  return out
}

/** 生成一个 UUIDv7。`now` 仅供测试注入时钟。 */
export function uuidv7(now: number = Date.now()): string {
  let timestamp = Math.max(now, lastTimestamp)
  if (timestamp === lastTimestamp) {
    counter += 1
    if (counter > MAX_COUNTER) {
      timestamp += 1
      counter = randomBytes(1)[0] as number
    }
  } else {
    // 新毫秒：计数器从随机低位起步，留足同毫秒内的递增空间
    counter = (randomBytes(1)[0] as number) & 0x7f
  }
  lastTimestamp = timestamp

  const bytes = randomBytes(16)
  // 48 位大端时间戳
  bytes[0] = Math.floor(timestamp / 2 ** 40) & 0xff
  bytes[1] = Math.floor(timestamp / 2 ** 32) & 0xff
  bytes[2] = (timestamp >>> 24) & 0xff
  bytes[3] = (timestamp >>> 16) & 0xff
  bytes[4] = (timestamp >>> 8) & 0xff
  bytes[5] = timestamp & 0xff
  // 版本 7 + 12 位计数器
  bytes[6] = 0x70 | ((counter >>> 8) & 0x0f)
  bytes[7] = counter & 0xff
  // RFC 9562 变体 10xx
  bytes[8] = 0x80 | ((bytes[8] as number) & 0x3f)

  const hex = toHex(bytes)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** 是否为合法的小写 UUIDv7 字符串。 */
export function isUuidV7(value: unknown): value is string {
  return typeof value === 'string' && UUID_V7_PATTERN.test(value)
}

/** 取出 UUIDv7 中的毫秒时间戳；非法输入返回 null。 */
export function uuidV7Timestamp(id: string): number | null {
  if (!isUuidV7(id)) return null
  return Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16)
}

export { UUID_V7_PATTERN }
