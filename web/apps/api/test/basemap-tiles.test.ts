import { mkdtemp, open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { basemapTileZxy } from '@zhijing/core'
import { PMTiles, type RangeResponse, type Source } from 'pmtiles'
import sharp from 'sharp'
import { afterAll, describe, expect, it } from 'vitest'
import { tileBasemap } from '../src/modules/space/tiles/tiler.js'

/** 本地文件作为 pmtiles 读取端的数据源（按偏移读） */
class FileSource implements Source {
  constructor(readonly path: string) {}
  getKey() {
    return this.path
  }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const handle = await open(this.path)
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      const data = buffer.subarray(0, bytesRead)
      return { data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) }
    } finally {
      await handle.close()
    }
  }
}

const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

async function workdir() {
  const d = await mkdtemp(join(tmpdir(), 'zj-tiles-test-'))
  dirs.push(d)
  return d
}

describe('底图切片 → PMTiles', () => {
  it('非 512 整数倍的图：金字塔级数、边缘补齐、读取端能取回每块瓦片', async () => {
    const dir = await workdir()
    const src = join(dir, 'src.png')
    // 构造一张 1300×700 的渐变测试图（左上红、右下蓝），边缘瓦片不满 512
    const w = 1300
    const h = 700
    const raw = Buffer.alloc(w * h * 3)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3
        raw[i] = 255 - Math.round((x / w) * 255)
        raw[i + 1] = 128
        raw[i + 2] = Math.round((y / h) * 255)
      }
    await sharp(raw, { raw: { width: w, height: h, channels: 3 } })
      .png()
      .toFile(src)
    const out = join(dir, 'out.pmtiles')
    const stages = new Set<string>()
    const result = await tileBasemap(src, out, { onProgress: (p) => void stages.add(p.stage) })
    expect(result.maxLevel).toBe(2) // 1300 → 650 → 325
    expect(result.tileCount).toBe(1 + 2 * 1 + 3 * 2) // 第 0 级 1 块，第 1 级 2×1，第 2 级 3×2
    expect([...stages]).toEqual(['preparing', 'tiling', 'packing'])

    const archive = new PMTiles(new FileSource(out))
    const header = await archive.getHeader()
    expect(header.minZoom).toBe(result.minZoom)
    expect(header.maxZoom).toBe(result.maxZoom)
    expect(header.numAddressedTiles).toBe(result.tileCount)
    const meta = (await archive.getMetadata()) as { zhijing: { width: number } }
    expect(meta.zhijing.width).toBe(1300)

    // 右下角边缘瓦片：512×512，补出来的部分透明
    const { z, x, y } = basemapTileZxy(2, 2, 1)
    const tile = await archive.getZxy(z, x, y)
    expect(tile).toBeDefined()
    const img = sharp(Buffer.from(tile!.data))
    const meta2 = await img.metadata()
    expect([meta2.width, meta2.height, meta2.format]).toEqual([512, 512, 'webp'])
    const { data } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const alphaAt = (px: number, py: number) => data[(py * 512 + px) * 4 + 3]
    expect(alphaAt(10, 10)).toBe(255) // 图内
    expect(alphaAt(500, 500)).toBe(0) // 补齐区
    // 金字塔外的瓦片不存在
    expect(await archive.getZxy(z, x + 5, y)).toBeUndefined()
  })

  it('韶山底图 3840×2160：0–3 共 4 级，8×5 + 4×3 + 2×2 + 1 = 57 块', async () => {
    const src = join(import.meta.dirname, '../../../../../work/datasets/shaoshan/basemap.jpg')
    const exists = await readFile(src).then(
      () => true,
      () => false,
    )
    if (!exists) return // CI 没有本地数据集时跳过（数据集不进仓库）
    const dir = await workdir()
    const result = await tileBasemap(src, join(dir, 'shaoshan.pmtiles'))
    expect(result.maxLevel).toBe(3)
    expect(result.tileCount).toBe(57)
  })
})
