import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, relative, resolve, sep } from 'node:path'

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
}

export interface DatasetFile {
  /** 数据集里写的相对路径 */
  path: string
  bytes: Uint8Array
  sha256: string
  contentType: string
}

/** 读数据集目录内的一个文件；路径越出目录或类型不支持时报错 */
export async function readDatasetFile(root: string, path: string): Promise<DatasetFile> {
  const base = resolve(root)
  const full = resolve(base, path)
  const rel = relative(base, full)
  if (rel.startsWith('..') || rel.startsWith(sep) || rel === '') {
    throw new Error(`资源路径越出了数据集目录：${path}`)
  }
  const contentType = MIME[extname(full).toLowerCase()]
  if (!contentType)
    throw new Error(`不支持的资源类型：${path}（支持 ${Object.keys(MIME).join(' ')}）`)
  const bytes = new Uint8Array(await readFile(full))
  return { path, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), contentType }
}

/** 读 PNG / JPEG 的像素尺寸（只看文件头，不解码）；其他格式返回 null */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // PNG：8 字节签名 + IHDR（宽高各 4 字节，大端）
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }
  // JPEG：逐段找 SOFn（C0–CF，除去 C4 DHT、C8、CC DAC）
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null
      const marker = bytes[offset + 1] as number
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        offset += 2
        continue
      }
      const length = view.getUint16(offset + 2)
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) }
      }
      offset += 2 + length
    }
  }
  return null
}

/** 内容寻址的对象 key：t/<租户>/sha256/<前两位>/<哈希><扩展名> */
export function assetStorageKey(tenantId: string, sha256: string, path: string): string {
  const ext = extname(path).toLowerCase().replace('.jpeg', '.jpg')
  return `t/${tenantId}/sha256/${sha256.slice(0, 2)}/${sha256}${ext}`
}
