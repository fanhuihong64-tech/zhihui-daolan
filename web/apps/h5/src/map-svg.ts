import type { TakeawayView } from '@zhijing/contract'

/**
 * 简化路线图（首屏就有，不加载底图）：按路线与各站的外接框取视野，SVG 画石青路线（白描边）、各站序号、出发点（朱砂）。
 * 坐标就是底图像素；线宽用 non-scaling-stroke，手机上粗细固定。没有路线时只画出发点与目的地，不画假路线；
 * 出发点优先用终端的「您在这里」，设备层没有坐标时用路线起点。
 */
const NS = 'http://www.w3.org/2000/svg'

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const node = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}

/** 出发点：终端的「您在这里」；设备层没给坐标时用路线第一个点（终端算好的起点节点）；都没有为 null（不画） */
export function startPoint(view: TakeawayView): { x: number; y: number } | null {
  if (view.here) return view.here
  const first = view.route?.legs[0]?.points
  return first && first.length >= 2 ? { x: first[0] as number, y: first[1] as number } : null
}

export function routeSvg(
  view: TakeawayView,
  label: { start: string; stopName: (i: number) => string },
) {
  const order = view.route?.order ?? view.stops.map((_, i) => i)
  const stops = order.map((i) => view.stops[i]).filter((s) => s !== undefined)
  const pts: Array<[number, number]> = []
  for (const leg of view.route?.legs ?? [])
    for (let i = 0; i + 1 < leg.points.length; i += 2)
      pts.push([leg.points[i] as number, leg.points[i + 1] as number])
  for (const s of stops) pts.push([s.x, s.y])
  const here = startPoint(view)
  if (here) pts.push([here.x, here.y])
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const w = Math.max(maxX - minX, 80)
  const h = Math.max(maxY - minY, 80)
  const pad = Math.max(w, h) * 0.14
  const vb = [minX - pad, minY - pad, w + pad * 2, h + pad * 2]
  // 画面单位：视野长边的 1/100（点与字随视野缩放，线宽固定像素）
  const u = Math.max(vb[2] as number, vb[3] as number) / 100
  const svg = el('svg', {
    viewBox: vb.join(' '),
    class: 'route-svg',
    role: 'img',
    'aria-label': stops.map((s, i) => label.stopName(i) || s.poiId).join(' → '),
    preserveAspectRatio: 'xMidYMid meet',
  })
  for (const leg of view.route?.legs ?? []) {
    const d: string[] = []
    for (let i = 0; i + 1 < leg.points.length; i += 2)
      d.push(`${i === 0 ? 'M' : 'L'}${leg.points[i]},${leg.points[i + 1]}`)
    const path = d.join(' ')
    svg.append(
      el('path', { d: path, class: 'route-casing', 'vector-effect': 'non-scaling-stroke' }),
    )
    svg.append(el('path', { d: path, class: 'route-line', 'vector-effect': 'non-scaling-stroke' }))
  }
  // 名字标签靠视野左右边缘时改成左 / 右对齐，免得被裁掉
  const anchor = (x: number) => {
    const t = (x - (vb[0] as number)) / (vb[2] as number)
    return t < 0.3 ? 'start' : t > 0.7 ? 'end' : 'middle'
  }
  const labelX = (x: number) => {
    const a = anchor(x)
    return a === 'start' ? x - u * 3 : a === 'end' ? x + u * 3 : x
  }
  if (here) {
    const g = el('g', { class: 'here' })
    g.append(el('circle', { cx: here.x, cy: here.y, r: u * 3.2, class: 'here-halo' }))
    g.append(el('circle', { cx: here.x, cy: here.y, r: u * 1.7, class: 'here-dot' }))
    const t = el('text', {
      x: labelX(here.x),
      'text-anchor': anchor(here.x),
      y: here.y + u * 6,
      class: 'here-label',
      'font-size': u * 3.4,
    })
    t.textContent = label.start
    g.append(t)
    svg.append(g)
  }
  stops.forEach((s, i) => {
    const g = el('g', { class: 'stop' })
    g.append(el('circle', { cx: s.x, cy: s.y, r: u * 3, class: 'stop-dot' }))
    const n = el('text', { x: s.x, y: s.y + u * 1.15, class: 'stop-num', 'font-size': u * 3.2 })
    n.textContent = String(i + 1)
    g.append(n)
    const name = el('text', {
      x: labelX(s.x),
      y: s.y - u * 4.4,
      'text-anchor': anchor(s.x),
      class: 'stop-label',
      'font-size': u * 3.4,
    })
    name.textContent = label.stopName(i)
    g.append(name)
    svg.append(g)
  })
  return svg
}
