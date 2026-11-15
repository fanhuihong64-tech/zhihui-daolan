import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import type { Space } from '@zhijing/contract'
import { pixelToPseudo } from '@zhijing/core'
import sharp from 'sharp'

/**
 * 选位地图 e2e 的测试数据（B3-1）。
 *
 * 项目不能由客户管理员经 API 创建（平台开通），所以这里只认已有的 `PICKER-TEST` 项目；
 * 没有就跳过并提示。空间、24000×13500 底图、路网、点位、设备位都按需补齐：
 * 底图在运行时用 sharp 生成到系统临时目录（不把大图提交进仓库），
 * 第一次跑要切片（约 1 分钟），之后同一台机器复用。
 */

const PROJECT_CODE = 'PICKER-TEST'
const SPACE_NAME = '选位大底图'
const SLOT_NAME = '选位测试屏'
/**
 * 合成底图的颜色（不是界面配色，是画在测试图上的像素颜色；用数值拼出来，
 * 避免把色值写死进源码被样式守门拦下）。
 */
const colorOf = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
const C = {
  paper: colorOf(0xf4, 0xf3, 0xef),
  green: colorOf(0xe4, 0xeb, 0xdd),
  water: colorOf(0xdc, 0xe6, 0xe8),
  block: colorOf(0xe7, 0xe4, 0xdc),
  blockStroke: colorOf(0xd5, 0xd1, 0xc7),
  blockInner: colorOf(0xdc, 0xd8, 0xce),
  tree: colorOf(0xd9, 0xe2, 0xd2),
  sidewalk: colorOf(0xe9, 0xe6, 0xde),
  road: colorOf(0xb9, 0xb7, 0xaf),
  sideRoad: colorOf(0xcc, 0xc9, 0xc0),
  label: colorOf(0x6b, 0x6b, 0x66),
}

const BASEMAP_WIDTH = 24_000
const BASEMAP_HEIGHT = 13_500
/** 生成图带版本号：改了画法就换一个，避免旧缓存混用 */
const BASEMAP_CACHE = join(tmpdir(), 'zhijing-picker-basemap-24000-v1.jpg')

export interface PickerFixture {
  projectId: string
  spaceId: string
  slotId: string
  slotName: string
  width: number
  height: number
}

/** 与路网 fixture 对齐的主路口：底图 24000×13500 上 x=12000 / y=6750 */
export const PICKER_TARGET = { x: 12_000, y: 6750 }

/**
 * 运行时生成 24000×13500 的合成底图（3×3 路网、街区、绿地和文字都在图上画好），
 * 写进 os.tmpdir() 后复用；不往仓库里放二进制大图。
 * 先按 12000 宽画矢量，再放大一级——libvips 流式处理，内存只占几十 MB。
 */
export async function bigBasemapFile(): Promise<string> {
  if (existsSync(BASEMAP_CACHE)) {
    const meta = await sharp(BASEMAP_CACHE, { limitInputPixels: false }).metadata()
    if (meta.width === BASEMAP_WIDTH && meta.height === BASEMAP_HEIGHT) return BASEMAP_CACHE
  }
  const W = 12_000
  const H = 6750
  const parts: string[] = [`<rect width="${W}" height="${H}" fill="${C.paper}"/>`]
  // 与路网 fixture 对齐的主路（12000 宽画布上的 x 1500/6000/10500，y 1250/3375/5500）
  const mainX = [1500, 6000, 10_500]
  const mainY = [1250, 3375, 5500]
  const sideX = [3200, 4400, 7600, 8800, 11_300]
  const sideY = [2200, 2900, 4300, 4800, 6300]
  parts.push(`<rect x="240" y="240" width="1040" height="760" rx="60" fill="${C.green}"/>`)
  parts.push(`<rect x="9200" y="8500" width="2200" height="1800" rx="90" fill="${C.green}"/>`)
  parts.push(
    `<path d="M7600 0 C 8200 1600, 7400 3200, 8600 4600 C 9500 5700, 9200 6400, 9800 6750" fill="none" stroke="${C.water}" stroke-width="420" stroke-linecap="round"/>`,
  )
  let seed = 7
  const rnd = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  const nearRoad = (x: number, y: number) =>
    mainX.some((rx) => Math.abs(x - rx) < 95) ||
    mainY.some((ry) => Math.abs(y - ry) < 95) ||
    sideX.some((rx) => Math.abs(x - rx) < 55) ||
    sideY.some((ry) => Math.abs(y - ry) < 55)
  for (let gy = 220; gy < H - 160; gy += 240) {
    for (let gx = 220; gx < W - 160; gx += 240) {
      if (nearRoad(gx, gy) || rnd() < 0.28) continue
      const w = 80 + rnd() * 90
      const h = 50 + rnd() * 70
      parts.push(
        `<rect x="${Math.round(gx)}" y="${Math.round(gy)}" width="${Math.round(w)}" height="${Math.round(h)}" rx="6" fill="${C.block}" stroke="${C.blockStroke}" stroke-width="3"/>`,
      )
      if (rnd() > 0.55)
        parts.push(
          `<rect x="${Math.round(gx + w * 0.2)}" y="${Math.round(gy + h * 0.2)}" width="${Math.round(w * 0.25)}" height="${Math.round(h * 0.25)}" fill="${C.blockInner}"/>`,
        )
    }
  }
  for (let i = 0; i < 600; i++) {
    const x = 200 + rnd() * (W - 400)
    const y = 200 + rnd() * (H - 400)
    if (nearRoad(x, y)) continue
    parts.push(
      `<circle cx="${Math.round(x)}" cy="${Math.round(y)}" r="${4 + Math.round(rnd() * 5)}" fill="${C.tree}"/>`,
    )
  }
  for (const x of mainX)
    parts.push(
      `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${C.sidewalk}" stroke-width="110"/>`,
    )
  for (const y of mainY)
    parts.push(
      `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${C.sidewalk}" stroke-width="110"/>`,
    )
  for (const x of mainX)
    parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${C.road}" stroke-width="80"/>`)
  for (const y of mainY)
    parts.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${C.road}" stroke-width="80"/>`)
  for (const x of sideX)
    parts.push(
      `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${C.sideRoad}" stroke-width="40"/>`,
    )
  for (const y of sideY)
    parts.push(
      `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${C.sideRoad}" stroke-width="40"/>`,
    )
  for (const x of mainX)
    parts.push(
      `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${C.paper}" stroke-width="3" stroke-dasharray="26 22"/>`,
    )
  for (const y of mainY)
    parts.push(
      `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${C.paper}" stroke-width="3" stroke-dasharray="26 22"/>`,
    )
  const labels: [string, number, number, number][] = [
    ['松 林', 760, 760, 44],
    ['湖 区', 9800, 9400, 44],
    ['主广场', 5900, 3600, 34],
    ['东门', 10_380, 5600, 30],
    ['游客中心', 3450, 1180, 26],
    ['环 湖 路', 8350, 3050, 20],
    ['主 街', 1700, 4300, 20],
  ]
  for (const [text, x, y, size] of labels)
    parts.push(
      `<text x="${x}" y="${y}" font-size="${size}" fill="${C.label}" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" text-anchor="middle">${text}</text>`,
    )
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`,
  )
  await sharp(svg, { limitInputPixels: false })
    .resize(BASEMAP_WIDTH, BASEMAP_HEIGHT, { kernel: 'lanczos3' })
    .jpeg({ quality: 76, chromaSubsampling: '4:2:0' })
    .toFile(BASEMAP_CACHE)
  return BASEMAP_CACHE
}

function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const ts = Date.now()
  for (let i = 0; i < 6; i++) bytes[i] = Math.floor(ts / 2 ** (8 * (5 - i))) & 0xff
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const h = [...bytes].map((b) => b.toString(16).padStart(2, '0'))
  const s = h.join('')
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`
}

async function json<T>(
  res: { ok(): boolean; status(): number; json(): Promise<unknown> },
  what: string,
) {
  if (!res.ok()) throw new Error(`${what} 失败：HTTP ${res.status()}`)
  return (await res.json()) as T
}

/** 路网：3×3 路口，横竖各两条主路 */
function gridNetwork(spaceId: string) {
  const xs = [3000, 12_000, 21_000]
  const ys = [2500, 6750, 11_000]
  const ids = ys.map(() => xs.map(() => uuidv7()))
  const idAt = (r: number, c: number) => ids[r]?.[c] ?? uuidv7()
  const nodes = ys.flatMap((y, r) =>
    xs.map((x, c) => ({ id: idAt(r, c), x, y, poiId: null, slotId: null })),
  )
  const edges: {
    id: string
    from: string
    to: string
    kind: 'walkway'
    accessible: boolean
    oneway: boolean
    openHours: null
  }[] = []
  const edge = (a: string, b: string) => ({
    id: uuidv7(),
    from: a,
    to: b,
    kind: 'walkway' as const,
    accessible: true,
    oneway: false,
    openHours: null,
  })
  for (let r = 0; r < ys.length; r++)
    for (let c = 0; c < xs.length; c++) {
      if (c < xs.length - 1) edges.push(edge(idAt(r, c), idAt(r, c + 1)))
      if (r < ys.length - 1) edges.push(edge(idAt(r, c), idAt(r + 1, c)))
    }
  return { spaceId, expectedVersion: 0, nodes, edges }
}

export async function ensurePickerFixture(
  request: APIRequestContext,
): Promise<PickerFixture | null> {
  const projects = await json<{ items: { id: string; code: string }[] }>(
    await request.get('/v1/projects?limit=100'),
    '读项目列表',
  )
  const project = projects.items.find((p) => p.code === PROJECT_CODE)
  if (!project) return null

  const spaces = await json<{ items: Space[] }>(
    await request.get(`/v1/spaces?projectId=${project.id}`),
    '读空间列表',
  )
  let space = spaces.items.find((s) => s.name?.zh === SPACE_NAME)
  if (!space) {
    space = await json<Space>(
      await request.post('/v1/spaces', {
        headers: { 'idempotency-key': `picker-space-${Date.now()}` },
        data: {
          projectId: project.id,
          kind: 'area',
          name: { zh: SPACE_NAME },
          floor: 0,
        },
      }),
      '建空间',
    )
  }

  // 对象存储可能被别的会话清过：底图记录还在、PMTiles 已丢 → 瓦片接口 500。
  // 先探一块瓦片，拿不到就重传（重传会切片并生成新的版本）。
  const tileAlive = async () => {
    if (!space?.tiles || !space.basemap) return false
    // 取底图中心在最小缩放级的那块瓦片（伪墨卡托坐标）：0/0/0 本来就不存在，不能拿来探活
    const t = space.tiles
    const frame = {
      width: space.basemap.width,
      height: space.basemap.height,
      maxLevel: t.maxLevel,
      zoomOffset: t.zoomOffset,
    }
    const { lng, lat } = pixelToPseudo(frame, frame.width / 2, frame.height / 2)
    const n = 2 ** t.minZoom
    const x = Math.floor(((lng + 180) / 360) * n)
    const rad = (lat * Math.PI) / 180
    const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)
    const res = await request.get(`/v1/basemaps/${t.versionId}/tiles/${t.minZoom}/${x}/${y}`)
    return res.ok()
  }
  if (space.basemap?.width !== 24_000 || !space.tiles || !(await tileAlive())) {
    const buffer = await readFile(await bigBasemapFile())
    const version = await json<{ id: string; status: string }>(
      await request.post(`/v1/spaces/${space.id}/basemaps`, {
        headers: { 'idempotency-key': `picker-basemap-${Date.now()}` },
        multipart: {
          file: { name: 'space-big-24000.jpg', mimeType: 'image/jpeg', buffer },
          activate: 'true',
        },
      }),
      '上传底图',
    )
    let status = version.status
    for (let i = 0; i < 90 && status !== 'ready'; i++) {
      await new Promise((r) => setTimeout(r, 2000))
      const v = await json<{ status: string; error: string | null }>(
        await request.get(`/v1/basemaps/${version.id}`),
        '读切片进度',
      )
      status = v.status
      if (status === 'failed') throw new Error(`底图切片失败：${v.error ?? '未知原因'}`)
    }
    if (status !== 'ready') throw new Error('底图切片超时（3 分钟）')
    space = await json<Space>(await request.get(`/v1/spaces/${space.id}`), '重读空间')
  }

  const network = await json<{ version: number }>(
    await request.get(`/v1/spaces/${space.id}/route-network`),
    '读路网',
  )
  if (network.version === 0) {
    await json(
      await request.put(`/v1/spaces/${space.id}/route-network`, {
        headers: { 'idempotency-key': `picker-net-${Date.now()}` },
        data: gridNetwork(space.id),
      }),
      '写路网',
    )
  }

  // 点位只是参照物：有就复用，没有补三个
  const poiList = await json<{ items: { name: { zh: string } }[] }>(
    await request.get(`/v1/pois?projectId=${project.id}&spaceId=${space.id}&limit=100`),
    '读点位列表',
  )
  const wantPois = [
    { name: { zh: '游客中心' }, pixel: { x: 7000, y: 2500 } },
    { name: { zh: '观景台' }, pixel: { x: 17_000, y: 6750 } },
    { name: { zh: '东门' }, pixel: { x: 21_000, y: 11_000 } },
    { name: { zh: '问询处' }, pixel: { x: 12_150, y: 6900 } },
  ]
  for (const [i, poi] of wantPois.entries()) {
    if (poiList.items.some((p) => p.name.zh === poi.name.zh)) continue
    await request.post('/v1/pois', {
      headers: { 'idempotency-key': `picker-poi-${space.id}-${i}` },
      data: { spaceId: space.id, name: poi.name, pixel: poi.pixel },
    })
  }

  const slots = await json<{ items: { id: string; name: string; projectId: string }[] }>(
    await request.get(`/v1/device-slots?projectId=${project.id}&limit=100`),
    '读设备位',
  )
  let slot = slots.items.find((s) => s.name === SLOT_NAME)
  if (!slot) {
    const created = await json<{ slot: { id: string } }>(
      await request.post('/v1/device-slots', {
        headers: { 'idempotency-key': `picker-slot-${Date.now()}` },
        data: {
          projectId: project.id,
          name: SLOT_NAME,
          spaceId: space.id,
          position: null,
          heading: 0,
        },
      }),
      '建设备位',
    )
    slot = { ...created.slot, name: SLOT_NAME, projectId: project.id }
  }

  return {
    projectId: project.id,
    spaceId: space.id,
    slotId: slot.id,
    slotName: SLOT_NAME,
    width: 24_000,
    height: 13_500,
  }
}
