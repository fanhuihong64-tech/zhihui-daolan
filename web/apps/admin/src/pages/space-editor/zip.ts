/**
 * 读 zip 里的文件（批量导入图标用）：只支持「存储」与「deflate」两种压缩方式，够用即可；
 * 解压用浏览器自带的 DecompressionStream('deflate-raw')，不引第三方库。跳过目录、隐藏文件与 __MACOSX。
 */
export interface ZipEntry {
  name: string
  bytes: Uint8Array
}

const MAX_ENTRIES = 500
const MAX_ENTRY_BYTES = 2 * 1024 * 1024

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function readZip(buffer: ArrayBuffer): Promise<ZipEntry[]> {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  // 中央目录结束记录：从尾部往前找签名 0x06054b50
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('不是 zip 文件')
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const utf8 = new TextDecoder('utf-8')
  const gbk = (() => {
    try {
      return new TextDecoder('gbk')
    } catch {
      return utf8
    }
  })()
  const out: ZipEntry[] = []
  for (let n = 0; n < Math.min(count, MAX_ENTRIES); n++) {
    if (view.getUint32(p, true) !== 0x02014b50) break
    const flags = view.getUint16(p + 8, true)
    const method = view.getUint16(p + 10, true)
    const compressed = view.getUint32(p + 20, true)
    const size = view.getUint32(p + 24, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    const rawName = bytes.subarray(p + 46, p + 46 + nameLen)
    // 第 11 位置 1 表示 UTF-8 文件名；否则多半是 Windows 中文系统打的包（GBK）
    const name = (flags & 0x800 ? utf8 : gbk).decode(rawName)
    p += 46 + nameLen + extraLen + commentLen
    const base = name.split('/').pop() ?? ''
    if (!base || name.endsWith('/') || base.startsWith('.') || name.startsWith('__MACOSX')) continue
    if (size > MAX_ENTRY_BYTES) continue
    const lNameLen = view.getUint16(local + 26, true)
    const lExtraLen = view.getUint16(local + 28, true)
    const start = local + 30 + lNameLen + lExtraLen
    const data = bytes.subarray(start, start + compressed)
    if (method === 0) out.push({ name, bytes: data.slice() })
    else if (method === 8) out.push({ name, bytes: await inflateRaw(data) })
  }
  return out
}
