import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BASEMAP_TILE_SIZE,
  BASEMAP_ZOOM_OFFSET,
  basemapLevelSize,
  basemapMaxLevel,
  basemapPseudoBounds,
  basemapTileZxy,
  pixelToPseudo,
} from '@zhijing/core'
import { zxyToTileId } from 'pmtiles'
import sharp from 'sharp'
import { PmTileType, PmtilesWriter } from './pmtiles-writer.js'

/**
 * 底图切片（终端体验设计 §11.2）：任意大小的底图 → 512 瓦片金字塔（WebP）→ 单文件 PMTiles。
 *
 * 不爆内存的做法：libvips 按条带流式处理，整张图从不完整解码进内存。
 * 1. 原图 → 最大级的分块 TIFF（512 块、deflate），之后每取一块瓦片只读那一块；
 * 2. 每一级由上一级缩小一半得到（同样是分块 TIFF）；
 * 3. 按 TileID 顺序（级别从小到大、级内 Hilbert 序）逐块裁出、补齐到 512（透明）、编码 WebP，追加进 PMTiles。
 * 进度按「已写瓦片 / 总瓦片」计算，最大级 TIFF 的生成单独占一段。
 */

export interface TileProgress {
  stage: 'preparing' | 'tiling' | 'packing'
  done: number
  total: number
}

export interface TileResult {
  width: number
  height: number
  maxLevel: number
  zoomOffset: number
  minZoom: number
  maxZoom: number
  tileCount: number
  uniqueTiles: number
  byteSize: number
}

export interface TileOptions {
  quality?: number
  lossless?: boolean
  onProgress?: (progress: TileProgress) => void | Promise<void>
  /** sharp 并发线程（默认 libvips 自己定）；测试里调小 */
  concurrency?: number
}

/** 原图像素上限：5 亿像素（终端体验设计：3–5 亿像素）。超出时拒收，提示拆图。 */
export const BASEMAP_MAX_PIXELS = 500_000_000

const open = (path: string) =>
  sharp(path, { limitInputPixels: BASEMAP_MAX_PIXELS, sequentialRead: true, failOn: 'error' })

export async function probeBasemap(path: string) {
  const meta = await sharp(path, { limitInputPixels: BASEMAP_MAX_PIXELS }).metadata()
  if (!meta.width || !meta.height) throw new Error('读不到底图尺寸')
  // 带 EXIF 方向的照片按方向转正后的尺寸算
  const rotated = (meta.orientation ?? 1) >= 5
  return {
    width: rotated ? meta.height : meta.width,
    height: rotated ? meta.width : meta.height,
    format: meta.format,
  }
}

export async function tileBasemap(
  sourcePath: string,
  outputPath: string,
  options: TileOptions = {},
): Promise<TileResult> {
  if (options.concurrency) sharp.concurrency(options.concurrency)
  const { width, height } = await probeBasemap(sourcePath)
  const maxLevel = basemapMaxLevel(width, height)
  const levels = Array.from({ length: maxLevel + 1 }, (_, level) =>
    basemapLevelSize(width, height, level, maxLevel),
  )
  const total = levels.reduce((sum, l) => sum + l.columns * l.rows, 0)
  const report = (p: TileProgress) => options.onProgress?.(p)
  const work = await mkdtemp(join(tmpdir(), 'zj-tiles-'))
  try {
    await report({ stage: 'preparing', done: 0, total })
    const tiff = (level: number) => join(work, `level-${level}.tif`)
    const tiffOptions = {
      tile: true,
      tileWidth: BASEMAP_TILE_SIZE,
      tileHeight: BASEMAP_TILE_SIZE,
      compression: 'deflate' as const,
      predictor: 'horizontal' as const,
    }
    // 最大级：原图转正、统一成 sRGB 三通道（透明图保留 alpha）
    await open(sourcePath).rotate().toColourspace('srgb').tiff(tiffOptions).toFile(tiff(maxLevel))
    for (let level = maxLevel - 1; level >= 0; level--) {
      // biome-ignore lint/style/noNonNullAssertion: level 在 [0, maxLevel) 内，levels 按级数构造齐全
      const size = levels[level]!
      await open(tiff(level + 1))
        .resize(size.width, size.height, { kernel: 'lanczos3', fit: 'fill' })
        .tiff(tiffOptions)
        .toFile(tiff(level))
    }

    const writer = new PmtilesWriter(join(work, 'tiles.bin'))
    let done = 0
    let lastReport = 0
    for (let level = 0; level <= maxLevel; level++) {
      // biome-ignore lint/style/noNonNullAssertion: level 在 [0, maxLevel] 内，levels 按级数构造齐全
      const size = levels[level]!
      const cells: { tx: number; ty: number; id: number }[] = []
      for (let ty = 0; ty < size.rows; ty++)
        for (let tx = 0; tx < size.columns; tx++) {
          const { z, x, y } = basemapTileZxy(level, tx, ty)
          cells.push({ tx, ty, id: zxyToTileId(z, x, y) })
        }
      cells.sort((a, b) => a.id - b.id)
      for (const cell of cells) {
        const left = cell.tx * BASEMAP_TILE_SIZE
        const top = cell.ty * BASEMAP_TILE_SIZE
        const w = Math.min(BASEMAP_TILE_SIZE, size.width - left)
        const h = Math.min(BASEMAP_TILE_SIZE, size.height - top)
        let image = sharp(tiff(level), { limitInputPixels: BASEMAP_MAX_PIXELS }).extract({
          left,
          top,
          width: w,
          height: h,
        })
        if (w < BASEMAP_TILE_SIZE || h < BASEMAP_TILE_SIZE) {
          // 边缘瓦片补齐到 512，补出来的部分透明（MapLibre 只接受等边瓦片）
          image = image.ensureAlpha().extend({
            right: BASEMAP_TILE_SIZE - w,
            bottom: BASEMAP_TILE_SIZE - h,
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          })
        }
        const body = await image
          .webp(
            options.lossless
              ? { lossless: true, effort: 4 }
              : { quality: options.quality ?? 85, alphaQuality: 100, effort: 4 },
          )
          .toBuffer()
        const { z, x, y } = basemapTileZxy(level, cell.tx, cell.ty)
        await writer.addTile(z, x, y, body)
        done++
        if (done === total || Date.now() - lastReport > 250) {
          lastReport = Date.now()
          await report({ stage: 'tiling', done, total })
        }
      }
    }

    await report({ stage: 'packing', done: total, total })
    const frame = { width, height, maxLevel }
    const [[west, south], [east, north]] = basemapPseudoBounds(frame)
    const center = pixelToPseudo(frame, width / 2, height / 2)
    const minZoom = BASEMAP_ZOOM_OFFSET
    const maxZoom = BASEMAP_ZOOM_OFFSET + maxLevel
    const byteSize = await writer.finish(outputPath, {
      tileType: PmTileType.webp,
      minZoom,
      maxZoom,
      bounds: [west, south, east, north],
      center: { ...center, zoom: minZoom },
      metadata: {
        name: 'zhijing-basemap',
        format: 'webp',
        type: 'baselayer',
        // 坐标约定写进元数据，终端读包时自检
        zhijing: {
          projection: 'pixel-mercator',
          width,
          height,
          maxLevel,
          zoomOffset: BASEMAP_ZOOM_OFFSET,
          tileSize: BASEMAP_TILE_SIZE,
        },
      },
    })
    return {
      width,
      height,
      maxLevel,
      zoomOffset: BASEMAP_ZOOM_OFFSET,
      minZoom,
      maxZoom,
      tileCount: writer.tileCount,
      uniqueTiles: writer.uniqueCount,
      byteSize,
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
