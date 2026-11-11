/**
 * 内容包 v1 的格式原语（docs/内容包格式.md §3）：内容哈希、签名原文、Ed25519 签名与校验、密钥标识、
 * 只存储（不压缩）的 zip 写入与读取。安卓端 com.zhijing.core.content 照抄同一套规则，
 * 两边用同一组测试向量（web/tools/package-build/test/vectors/package-v1.json，复制到 android/core/src/test/resources/）校验。
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto'
import { crc32 } from 'node:zlib'
import { PACKAGE_SIGNING_PREFIX, type PackageFile } from '@zhijing/contract'

export const sha256Hex = (data: Uint8Array | string) =>
  createHash('sha256').update(data).digest('hex')

/** 内容哈希：files 按 path（UTF-8 字节序）排序后逐行 `path\tsha256\tsize\n`，整体取 SHA-256。 */
export function contentHash(files: readonly Pick<PackageFile, 'path' | 'sha256' | 'size'>[]) {
  const lines = [...files]
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
    .map((f) => `${f.path}\t${f.sha256}\t${f.size}\n`)
    .join('')
  return sha256Hex(lines)
}

/** 签名原文：`zhijing-package-v1\n` + manifest.json 原始字节（不做 JSON 规范化，签什么字节就验什么字节）。 */
export function signingMessage(manifestBytes: Uint8Array) {
  return Buffer.concat([Buffer.from(`${PACKAGE_SIGNING_PREFIX}\n`), manifestBytes])
}

// Ed25519 的 PKCS#8 / SPKI 固定前缀：私钥种子 32 字节、公钥 32 字节直接拼在后面
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export function privateKeyFromSeed(seed: Uint8Array): KeyObject {
  if (seed.length !== 32) throw new Error('Ed25519 种子必须是 32 字节')
  return createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  })
}

export function publicKeyBytes(key: KeyObject): Buffer {
  const der = createPublicKey(key).export({ format: 'der', type: 'spki' })
  return der.subarray(SPKI_PREFIX.length)
}

export function publicKeyFromBytes(raw: Uint8Array): KeyObject {
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' })
}

/** 密钥标识：公钥原始 32 字节的 SHA-256 前 16 位十六进制 */
export const keyIdOf = (publicKey: Uint8Array) => sha256Hex(publicKey).slice(0, 16)

/** 对 manifest.json 原始字节签名，返回 manifest.sig 的内容（base64 + 换行） */
export function signManifest(manifestBytes: Uint8Array, privateKey: KeyObject) {
  return `${sign(null, signingMessage(manifestBytes), privateKey).toString('base64')}\n`
}

export function verifyManifest(manifestBytes: Uint8Array, sigText: string, publicKey: Uint8Array) {
  const signature = Buffer.from(sigText.trim(), 'base64')
  if (signature.length !== 64) return false
  return verify(null, signingMessage(manifestBytes), publicKeyFromBytes(publicKey), signature)
}

// ───────────────────────── zip（只存储） ─────────────────────────
// 瓦片已是 WebP、JSON 很小，压缩收益低；只存储让终端可以按偏移直接读，也避免解压炸弹。

export interface ZipEntry {
  path: string
  data: Uint8Array
}

/** 写只存储 zip：固定时间戳（1980-01-01），同样的输入产出同样的字节。 */
export function writeZip(entries: readonly ZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    // 条目已是 Buffer 时直接引用不拷贝（调用方常把整包条目转手组装，逐个拷贝等于
    // 把整包在内存里再翻一倍）；输出的字节与拷贝与否无关，最终 concat 仍是一份。
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data)
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // 需要的版本
    local.writeUInt16LE(0x0800, 6) // 文件名 UTF-8
    local.writeUInt16LE(0, 8) // 只存储
    local.writeUInt16LE(0, 10) // 时间
    local.writeUInt16LE(0x21, 12) // 日期 1980-01-01
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + data.length
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

/** zip 中央目录一条：路径、CRC-32、大小与本地头偏移（分段读大包时先只取目录，不碰条目本体） */
export interface ZipDirectoryEntry {
  path: string
  crc32: number
  size: number
  localHeaderOffset: number
}

/**
 * 只解析中央目录：给的 buffer 必须从中央目录起始处开始、直到 zip 结尾（EOCD 在其内）。
 * 大对象不必整包进内存——先按范围取尾巴（目录+结束记录）就能拿到每个条目的落点，
 * 再按条目逐个范围读本体。
 */
export function parseCentralDirectory(region: Buffer): ZipDirectoryEntry[] {
  const endAt = region.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (endAt < 0) throw new Error('不是 zip')
  const count = region.readUInt16LE(endAt + 10)
  const entries: ZipDirectoryEntry[] = []
  let at = 0
  for (let i = 0; i < count; i++) {
    if (region.readUInt32LE(at) !== 0x02014b50) throw new Error('zip 中央目录损坏')
    const method = region.readUInt16LE(at + 10)
    const crc = region.readUInt32LE(at + 16)
    const size = region.readUInt32LE(at + 20)
    const nameLen = region.readUInt16LE(at + 28)
    const extraLen = region.readUInt16LE(at + 30)
    const commentLen = region.readUInt16LE(at + 32)
    const localAt = region.readUInt32LE(at + 42)
    const path = region.subarray(at + 46, at + 46 + nameLen).toString('utf8')
    if (method !== 0) throw new Error(`${path}：内容包只接受只存储的 zip 条目`)
    entries.push({ path, crc32: crc, size, localHeaderOffset: localAt })
    at += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

/** 流式写 zip 的一条：大小与 CRC-32 必须先知道（多来自基线包的中央目录，或小条目现算） */
export interface ZipStreamEntry {
  path: string
  size: number
  crc32: number
  data: AsyncIterable<Uint8Array>
}

/**
 * 流式版 writeZip：布局与 writeZip 逐字节一致（只存储、固定时间戳），但条目本体
 * 逐块给——拼大包时峰值内存只与块大小同阶，不再把整包攒在内存里。
 */
export async function* writeZipStream(entries: readonly ZipStreamEntry[]): AsyncGenerator<Buffer> {
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(entry.crc32, 14)
    local.writeUInt32LE(entry.size, 18)
    local.writeUInt32LE(entry.size, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    yield local
    yield name
    let written = 0
    for await (const chunk of entry.data) {
      written += chunk.byteLength
      yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    }
    if (written !== entry.size)
      throw new Error(`zip 条目 ${entry.path} 实际 ${written} 字节，与声明 ${entry.size} 不符`)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(entry.crc32, 16)
    central.writeUInt32LE(entry.size, 20)
    central.writeUInt32LE(entry.size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + entry.size
  }
  let centralSize = 0
  for (const central of centrals) {
    centralSize += central.length
    yield central
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  yield end
}

/** 读只存储 zip（测试与差分用）；遇到压缩条目直接报错。 */
export function readZip(zip: Buffer): ZipEntry[] {
  const endAt = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (endAt < 0) throw new Error('不是 zip')
  const count = zip.readUInt16LE(endAt + 10)
  let at = zip.readUInt32LE(endAt + 16)
  const entries: ZipEntry[] = []
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('zip 中央目录损坏')
    const method = zip.readUInt16LE(at + 10)
    const size = zip.readUInt32LE(at + 20)
    const nameLen = zip.readUInt16LE(at + 28)
    const extraLen = zip.readUInt16LE(at + 30)
    const commentLen = zip.readUInt16LE(at + 32)
    const localAt = zip.readUInt32LE(at + 42)
    const path = zip.subarray(at + 46, at + 46 + nameLen).toString('utf8')
    if (method !== 0) throw new Error(`${path}：内容包只接受只存储的 zip 条目`)
    const dataAt = localAt + 30 + zip.readUInt16LE(localAt + 26) + zip.readUInt16LE(localAt + 28)
    entries.push({ path, data: zip.subarray(dataAt, dataAt + size) })
    at += 46 + nameLen + extraLen + commentLen
  }
  return entries
}
