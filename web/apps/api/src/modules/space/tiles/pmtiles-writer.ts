import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, type WriteStream } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { gzipSync } from 'node:zlib'
import { zxyToTileId } from 'pmtiles'

/**
 * PMTiles v3 单文件写入器（规范 https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md）。
 * 社区 JS 包只有读取端，这里按规范自写：瓦片数据边生成边追加到临时文件（不在内存里攒），
 * 内容相同的瓦片只存一份（按 SHA-256 去重，连续相同的合并为 run-length），
 * 目录超过根目录上限（16 KB）时拆叶子目录。读取端用 `pmtiles` 包校验（见测试）。
 *
 * 用法：按 TileID 升序 addTile（同一级内按 Hilbert 序；级别从小到大），最后 finish。
 */

const HEADER_SIZE = 127
const ROOT_MAX = 16_384 - HEADER_SIZE

export const PmCompression = { none: 1, gzip: 2 } as const
export const PmTileType = { png: 2, jpeg: 3, webp: 4 } as const

interface Entry {
  tileId: number
  offset: number
  length: number
  runLength: number
}

export interface PmtilesHeaderInput {
  tileType: (typeof PmTileType)[keyof typeof PmTileType]
  minZoom: number
  maxZoom: number
  /** [西, 南, 东, 北]（度） */
  bounds: [number, number, number, number]
  center: { lng: number; lat: number; zoom: number }
  metadata: Record<string, unknown>
}

function writeVarint(out: number[], value: number) {
  let v = value
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80)
    v = Math.floor(v / 0x80)
  }
  out.push(v)
}

function serializeDirectory(entries: readonly Entry[]): Buffer {
  const out: number[] = []
  writeVarint(out, entries.length)
  let last = 0
  for (const e of entries) {
    writeVarint(out, e.tileId - last)
    last = e.tileId
  }
  for (const e of entries) writeVarint(out, e.runLength)
  for (const e of entries) writeVarint(out, e.length)
  entries.forEach((e, i) => {
    const prev = entries[i - 1]
    if (i > 0 && prev && e.offset === prev.offset + prev.length) writeVarint(out, 0)
    else writeVarint(out, e.offset + 1)
  })
  return gzipSync(Buffer.from(out))
}

/** 根目录放得下就一层；放不下按固定条数切叶子目录，叶子越大根越小，直到根目录 ≤ 16 KB。 */
function buildDirectories(entries: readonly Entry[]) {
  const root = serializeDirectory(entries)
  if (root.length <= ROOT_MAX) return { root, leaves: Buffer.alloc(0) }
  for (let leafSize = 4096; ; leafSize *= 2) {
    const leafBuffers: Buffer[] = []
    const rootEntries: Entry[] = []
    let offset = 0
    for (let i = 0; i < entries.length; i += leafSize) {
      const chunk = entries.slice(i, i + leafSize)
      const buf = serializeDirectory(chunk)
      // biome-ignore lint/style/noNonNullAssertion: chunk 由条目切分得到、不会为空片
      rootEntries.push({ tileId: chunk[0]!.tileId, offset, length: buf.length, runLength: 0 })
      leafBuffers.push(buf)
      offset += buf.length
    }
    const rootBuf = serializeDirectory(rootEntries)
    if (rootBuf.length <= ROOT_MAX) return { root: rootBuf, leaves: Buffer.concat(leafBuffers) }
  }
}

function headerBuffer(
  input: PmtilesHeaderInput,
  layout: {
    rootLength: number
    metadataLength: number
    leavesLength: number
    dataLength: number
    addressed: number
    entries: number
    contents: number
  },
) {
  const b = Buffer.alloc(HEADER_SIZE)
  b.write('PMTiles', 0, 'ascii')
  b.writeUInt8(3, 7)
  const rootOffset = HEADER_SIZE
  const metadataOffset = rootOffset + layout.rootLength
  const leavesOffset = metadataOffset + layout.metadataLength
  const dataOffset = leavesOffset + layout.leavesLength
  const u64 = (value: number, at: number) => b.writeBigUInt64LE(BigInt(value), at)
  u64(rootOffset, 8)
  u64(layout.rootLength, 16)
  u64(metadataOffset, 24)
  u64(layout.metadataLength, 32)
  u64(leavesOffset, 40)
  u64(layout.leavesLength, 48)
  u64(dataOffset, 56)
  u64(layout.dataLength, 64)
  u64(layout.addressed, 72)
  u64(layout.entries, 80)
  u64(layout.contents, 88)
  b.writeUInt8(1, 96) // clustered：数据按 TileID 顺序写入
  b.writeUInt8(PmCompression.gzip, 97) // 目录与元数据 gzip
  b.writeUInt8(PmCompression.none, 98) // 瓦片本身已是 WebP，不再压缩
  b.writeUInt8(input.tileType, 99)
  b.writeUInt8(input.minZoom, 100)
  b.writeUInt8(input.maxZoom, 101)
  const e7 = (deg: number) => Math.round(deg * 1e7)
  const [w, s, e, n] = input.bounds
  b.writeInt32LE(e7(w), 102)
  b.writeInt32LE(e7(s), 106)
  b.writeInt32LE(e7(e), 110)
  b.writeInt32LE(e7(n), 114)
  b.writeUInt8(input.center.zoom, 118)
  b.writeInt32LE(e7(input.center.lng), 119)
  b.writeInt32LE(e7(input.center.lat), 123)
  return b
}

export class PmtilesWriter {
  readonly #dataPath: string
  readonly #data: WriteStream
  readonly #entries: Entry[] = []
  readonly #byHash = new Map<string, { offset: number; length: number }>()
  #offset = 0
  #lastId = -1
  #addressed = 0

  constructor(tempDataPath: string) {
    this.#dataPath = tempDataPath
    this.#data = createWriteStream(tempDataPath)
  }

  get tileCount() {
    return this.#addressed
  }

  /** 去重后实际存了几份瓦片内容 */
  get uniqueCount() {
    return this.#byHash.size
  }

  async addTile(z: number, x: number, y: number, body: Uint8Array) {
    const tileId = zxyToTileId(z, x, y)
    if (tileId <= this.#lastId) throw new Error(`瓦片必须按 TileID 升序写入（${z}/${x}/${y}）`)
    this.#lastId = tileId
    this.#addressed++
    const hash = createHash('sha256').update(body).digest('hex')
    const seen = this.#byHash.get(hash)
    const last = this.#entries.at(-1)
    if (seen) {
      // 与上一条内容相同且 TileID 连续：合并成一段 run-length
      if (last && last.offset === seen.offset && last.tileId + last.runLength === tileId) {
        last.runLength++
        return
      }
      this.#entries.push({ tileId, offset: seen.offset, length: seen.length, runLength: 1 })
      return
    }
    const ref = { offset: this.#offset, length: body.byteLength }
    this.#byHash.set(hash, ref)
    this.#entries.push({ tileId, ...ref, runLength: 1 })
    this.#offset += body.byteLength
    if (!this.#data.write(body)) await new Promise((resolve) => this.#data.once('drain', resolve))
  }

  /** 写出最终文件：头 + 根目录 + 元数据 + 叶子目录 + 瓦片数据（从临时文件流式拷贝）。返回文件字节数。 */
  async finish(outputPath: string, input: PmtilesHeaderInput): Promise<number> {
    await new Promise<void>((resolve, reject) =>
      this.#data.end((error?: Error | null) => (error ? reject(error) : resolve())),
    )
    const { root, leaves } = buildDirectories(this.#entries)
    const metadata = gzipSync(Buffer.from(JSON.stringify(input.metadata)))
    const header = headerBuffer(input, {
      rootLength: root.length,
      metadataLength: metadata.length,
      leavesLength: leaves.length,
      dataLength: this.#offset,
      addressed: this.#addressed,
      entries: this.#entries.length,
      contents: this.#byHash.size,
    })
    const out = createWriteStream(outputPath)
    for (const part of [header, root, metadata, leaves]) {
      if (!out.write(part)) await new Promise((resolve) => out.once('drain', resolve))
    }
    await pipeline(createReadStream(this.#dataPath), out)
    await rm(this.#dataPath, { force: true })
    const handle = await open(outputPath)
    try {
      return (await handle.stat()).size
    } finally {
      await handle.close()
    }
  }
}
