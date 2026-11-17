import { POI_ICON_KEYS, type PoiIconKey } from '@zhijing/contract'

/**
 * 点位图标集（终端体验设计 §9）：poi-icons/ 是 docs/assets/terminal-icons/ 的同一批 SVG（测试保证逐字一致），
 * 终端的 VectorDrawable 由同一份几何生成。这里把它们画进 MapLibre 的精灵图：
 * - 点位：墨色圆角底板 + 白色图标（远处缩成墨点，见编辑器的分级显示）
 * - 选中：石青底板 + 藤黄光圈
 * - 设备位：墨色小方块；选中的设备位是「您在这里」：朱砂
 * 颜色全取 token（--zj-map-*），浅深主题切换后重画。
 */
const RAW = import.meta.glob('./poi-icons/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

export const POI_ICON_SVG: Record<PoiIconKey, string> = Object.fromEntries(
  POI_ICON_KEYS.map((key) => [key, RAW[`./poi-icons/${key}.svg`] ?? '']),
) as Record<PoiIconKey, string>

export const POI_ICON_LABELS: Record<PoiIconKey, string> = {
  ic_poi_scenic: '景点',
  ic_poi_exhibition: '展馆',
  ic_poi_memorial: '纪念馆',
  ic_poi_visitor_center: '游客中心',
  ic_poi_ticket: '售票',
  ic_poi_toilet: '厕所',
  ic_poi_toilet_accessible: '无障碍厕所',
  ic_poi_nursery: '母婴',
  ic_poi_parking: '停车',
  ic_poi_bus: '公交',
  ic_poi_entrance: '出入口',
  ic_poi_food: '餐饮',
  ic_poi_shop: '购物',
  ic_poi_medical: '医务',
  ic_poi_rest: '休息',
  ic_poi_viewpoint: '观景台',
  ic_poi_photo: '拍照点',
  ic_poi_charging: '充电',
  ic_poi_water: '饮水',
  ic_poi_info: '问询',
  ic_poi_accessible: '无障碍通道',
}

/** 没选图标的点位用的默认图标 */
export const DEFAULT_ICON: PoiIconKey = 'ic_poi_scenic'

export interface MapColors {
  poi: string
  ring: string
  selected: string
  halo: string
  here: string
  device: string
  route: string
  danger: string
  warning: string
}

export function readMapColors(el: Element = document.documentElement): MapColors {
  const css = getComputedStyle(el)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    poi: v('--zj-map-poi'),
    ring: v('--zj-map-poi-ring'),
    selected: v('--zj-map-selected'),
    halo: v('--zj-map-highlight'),
    here: v('--zj-map-you-are-here'),
    device: v('--zj-map-device'),
    route: v('--zj-map-route'),
    danger: v('--zj-status-danger'),
    warning: v('--zj-status-warning'),
  }
}

/** 图标 SVG 换色（源文件统一用黛蓝描画） */
export function tintSvg(svg: string, color: string) {
  return svg.replace(/#1[fF]2[aA]37/g, color)
}

function loadSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  })
}

/** 上传的图标按轮廓染色（不论原图什么颜色，都画成和内置图标一样的单色线性图标） */
export async function silhouette(url: string, color: string, size = 96) {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = reject
    i.src = url
  })
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d') as CanvasRenderingContext2D
  const w = img.naturalWidth || size
  const h = img.naturalHeight || size
  const k = Math.min(size / w, size / h)
  ctx.drawImage(img, (size - w * k) / 2, (size - h * k) / 2, w * k, h * k)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, size, size)
  return c
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

export interface SpriteImage {
  id: string
  data: ImageData
  pixelRatio: number
}

/**
 * 生成全部标记图片（按设备像素比画，屏幕上保持固定大小）：
 * marker-<key>、marker-<key>-sel、dot、dot-sel、device、device-here
 */
export async function buildSprites(
  colors: MapColors,
  ratio = Math.min(2, window.devicePixelRatio || 1),
  /** 项目换过的图标位：图标键 → 图片地址（SVG / PNG）。一律按轮廓染成底板上的白色，和内置图标同一种画法 */
  overrides: Partial<Record<PoiIconKey, string>> = {},
) {
  const out: SpriteImage[] = []
  const canvasOf = (size: number) => {
    const c = document.createElement('canvas')
    c.width = Math.round(size * ratio)
    c.height = Math.round(size * ratio)
    const ctx = c.getContext('2d') as CanvasRenderingContext2D
    ctx.scale(ratio, ratio)
    return { c, ctx }
  }
  const push = (id: string, c: HTMLCanvasElement) =>
    out.push({
      id,
      data: (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height),
      pixelRatio: ratio,
    })

  for (const key of POI_ICON_KEYS) {
    const custom = overrides[key]
    const glyph: CanvasImageSource = custom
      ? await silhouette(custom, colors.ring).catch(() =>
          loadSvg(tintSvg(POI_ICON_SVG[key] ?? '', colors.ring)),
        )
      : await loadSvg(tintSvg(POI_ICON_SVG[key] ?? '', colors.ring))
    for (const selected of [false, true]) {
      // 底板 28（选中 32）+ 白描边 2；选中外加藤黄光圈
      const plate = selected ? 32 : 28
      const size = plate + 16
      const { c, ctx } = canvasOf(size)
      const o = (size - plate) / 2
      if (selected) {
        ctx.fillStyle = colors.halo
        ctx.beginPath()
        ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
        ctx.fill()
      }
      roundRect(ctx, o, o, plate, plate, selected ? 9 : 8)
      ctx.fillStyle = selected ? colors.selected : colors.poi
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = colors.ring
      ctx.stroke()
      const g = plate - 10
      ctx.drawImage(glyph, (size - g) / 2, (size - g) / 2, g, g)
      push(selected ? `marker-${key}-sel` : `marker-${key}`, c)
    }
  }
  // 远处的墨点（与旧版地图的标记语言一致）
  for (const selected of [false, true]) {
    const size = selected ? 24 : 12
    const { c, ctx } = canvasOf(size)
    if (selected) {
      ctx.fillStyle = colors.halo
      ctx.beginPath()
      ctx.arc(12, 12, 12, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, selected ? 6 : 4, 0, Math.PI * 2)
    ctx.fillStyle = selected ? colors.selected : colors.poi
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = colors.ring
    ctx.stroke()
    push(selected ? 'dot-sel' : 'dot', c)
  }
  // 设备位：墨方块 + 四点手柄，看得见也抓得住（B3-2：可见 28px，命中区另算 44×44）；
  // 选中即「您在这里」：朱砂方块 + 藤黄细圈
  for (const here of [false, true]) {
    const size = here ? 32 : 28
    const { c, ctx } = canvasOf(size)
    if (here) {
      ctx.fillStyle = colors.halo
      ctx.beginPath()
      ctx.arc(size / 2, size / 2, 15, 0, Math.PI * 2)
      ctx.fill()
    }
    const plate = here ? 22 : 20
    roundRect(ctx, (size - plate) / 2, (size - plate) / 2, plate, plate, here ? 6 : 5)
    ctx.fillStyle = here ? colors.here : colors.device
    ctx.fill()
    ctx.lineWidth = here ? 2 : 1.5
    ctx.strokeStyle = colors.ring
    ctx.stroke()
    // 四点手柄：告诉用户这是可以抓的东西
    ctx.fillStyle = colors.ring
    const dot = 2
    const gap = 3.5
    for (const dx of [-gap, gap])
      for (const dy of [-gap, gap]) {
        ctx.beginPath()
        ctx.arc(size / 2 + dx, size / 2 + dy, dot, 0, Math.PI * 2)
        ctx.fill()
      }
    push(here ? 'device-here' : 'device', c)
  }
  return out
}
