/**
 * 点位清单 → 可写入的行：认列结果在 import-sheet，这里只做业务判断（纯函数，单测直接跑）。
 *
 * 口径：
 * - 有坐标的行按坐标落；经纬度要空间有配准才换算，没配准就把行放到「待放」。
 * - 没坐标的行：同名已有点位只有一个时更新它；没有同名就排成待放草稿牌。
 * - 幂等按「名称 + 坐标」：同名的已有点位里坐标相同（≤2 像素）的那一个才更新，
 *   坐标不同的同名点位另建，不会把「卫生间」都并成一个。
 * - 表内重名、坐标越界、缺名称、楼层对不上都是阻塞项；可单行改了再入。
 * - 表里的类型在项目里没有：默认按表里的名字随批新建这个分类（不拦），下拉里可改选已有分类。
 * - 已匹配到已有点位的行没有位置时沿用原位，不算「待放」。
 */
import type { I18nText, Poi, PoiType } from '@zhijing/contract'
import type { BasemapFrame, GeorefTransform } from '@zhijing/core'
import { georefGeoToPixel } from '@zhijing/core'

export type IssueCode =
  | 'missing_name'
  | 'type_new'
  | 'coord_partial'
  | 'coord_invalid'
  | 'coord_range'
  | 'no_georef'
  | 'duplicate_in_file'
  | 'ambiguous_name'
  | 'floor_mismatch'
  | 'same_name_elsewhere'

export type IssueField = 'name' | 'type' | 'coord' | 'floor' | 'row'

export interface RowIssue {
  code: IssueCode
  field: IssueField
  /** 就地短语，不写教程 */
  text: string
  blocking: boolean
  /** 细节（越界的底图尺寸等），界面放在悬停提示里 */
  detail?: string
}

export type RowAction = 'create' | 'update' | 'unchanged' | 'draft' | 'blocked'

export interface RowInput {
  id: string
  /** 表格里的行号（表头算第 1 行） */
  line: number
  name: string
  enName: string
  typeName: string
  floorText: string
  aliasText: string
  code: string
  intro: string
  /** 经纬度原值（两个都有才算一对） */
  geo: { lng: string; lat: string } | null
  /** 底图像素原值 */
  pixelInput: { x: string; y: string } | null
  /** 表格里只给了经度或只给了纬度 / 只给了 x 或 y */
  coordPartial: boolean
  /** 用户勾掉此行 */
  included: boolean
  /** 同名多个时用户选了哪一个 */
  targetId: string | null
}

export interface ImportRow extends RowInput {
  pixel: { x: number; y: number } | null
  /** 选中的已有分类；表里类型留空时显示已有点位的原分类 */
  typeId: string | null
  /** 表里的类型在项目里没有：写入时按这个名字新建分类 */
  newType: string | null
  /** 匹配到的已有点位当前位置（行里没给位置时沿用它） */
  targetPixel: { x: number; y: number } | null
  /** 同名候选（UI 让用户选） */
  matches: { id: string; name: string }[]
  action: RowAction
  targetId: string | null
  targetName: string | null
  issues: RowIssue[]
}

export interface ImportContext {
  frame: BasemapFrame | null
  georef: GeorefTransform | null
  /** 当前空间的楼层 */
  floor: number
  types: readonly PoiType[]
  pois: readonly Poi[]
  spaceId: string
}

export interface SheetRowSource {
  line: number
  name: string
  enName: string
  typeName: string
  floorText: string
  aliasText: string
  code: string
  intro: string
  geo: { lng: string; lat: string } | null
  pixelInput: { x: string; y: string } | null
  coordPartial: boolean
}

const norm = (text: string) =>
  text
    .trim()
    .replace(/[\s\u00A0]+/g, '')
    .toLowerCase()

/** 全角数字/符号换成半角，去掉温度、单位与前后缀（东经、北纬、px…） */
function numberText(text: string): string {
  return text
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/[－—–]/g, '-')
    .replace(/[，,]/g, '')
    .replace(/东经|西经|北纬|南纬|经度|纬度/g, '')
    .replace(/\b(?:px|pixel|m|米)\b/gi, '')
    .replace(/[°度]/g, ' ')
    .replace(/[′']/g, ' ')
    .replace(/[″"]/g, ' ')
    .trim()
}

/** 一个坐标格：十进制度或度分秒；认 E/W/S/N 后缀，西经/南纬取负 */
export function parseCoord(text: string): number | null {
  let raw = numberText(text)
  if (!raw) return null
  let sign = 1
  const prefix = /^([NSEW])\s*/i.exec(raw)?.[1]?.toUpperCase()
  if (prefix) raw = raw.slice(prefix.length).trim()
  const suffix = /([NSEW])\s*$/i.exec(raw)?.[1]?.toUpperCase()
  const hemi = suffix ?? prefix
  if (hemi === 'W' || hemi === 'S') sign = -1
  if (suffix) raw = raw.slice(0, -1).trim()
  const parts = raw.split(/\s+/).map((part) => Number(part))
  if (parts.some((n) => !Number.isFinite(n))) return null
  const [deg = Number.NaN, min = 0, sec = 0] = parts
  if (!Number.isFinite(deg)) return null
  const value = Math.abs(deg) + Math.abs(min) / 60 + Math.abs(sec) / 3600
  return sign * Math.sign(deg || 1) * value
}

/** 像素坐标：只认数字（可带 px/像素） */
export function parsePixel(text: string): number | null {
  const cleaned = numberText(text)
    .replace(/像素|pixel|px/gi, '')
    .trim()
  if (!cleaned) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

/** 表格行 → 待校验输入；没有坐标列也能用（只有名称） */
export function rowInputsOf(
  table: { rows: readonly (readonly string[])[] },
  columns: Partial<Record<string, number>>,
  headerRow = 0,
): RowInput[] {
  const cell = (row: readonly string[], field: string) =>
    columns[field] === undefined ? '' : (row[columns[field] as number] ?? '').trim()
  const has = (field: string) => columns[field] !== undefined
  const lngOnly = has('lng') && !has('lat')
  const latOnly = has('lat') && !has('lng')
  const xOnly = has('x') && !has('y')
  const yOnly = has('y') && !has('x')
  return table.rows.map((row, index) => {
    const lng = cell(row, 'lng')
    const lat = cell(row, 'lat')
    const x = cell(row, 'x')
    const y = cell(row, 'y')
    return {
      id: `row-${index + 1}`,
      line: headerRow + index + 2,
      name: cell(row, 'name'),
      enName: cell(row, 'enName'),
      typeName: cell(row, 'type'),
      floorText: cell(row, 'floor'),
      aliasText: cell(row, 'alias'),
      code: cell(row, 'code'),
      intro: cell(row, 'intro'),
      geo: lng || lat ? { lng, lat } : null,
      pixelInput: x || y ? { x, y } : null,
      coordPartial: lngOnly || latOnly || xOnly || yOnly,
      included: true,
      targetId: null,
    }
  })
}

function issue(
  code: IssueCode,
  field: IssueField,
  text: string,
  blocking = true,
  detail?: string,
): RowIssue {
  return detail ? { code, field, text, blocking, detail } : { code, field, text, blocking }
}

/** 同一个分类名的比较口径（去空白、不分大小写）：写入时同名的新分类只建一个 */
export const typeKey = (name: string) => norm(name)

function typeIdOf(name: string, types: readonly PoiType[]): string | null {
  const key = norm(name)
  if (!key) return null
  const hit = types.find(
    (type) => norm(type.name.zh) === key || (type.name.en && norm(type.name.en) === key),
  )
  return hit?.id ?? null
}

function samePixel(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2
}

function aliasesOf(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[、,，;；/|]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ]
}

function nameOf(row: RowInput, existing?: Poi | null): I18nText {
  const zh = row.name.trim()
  const en = row.enName.trim()
  if (en) return { zh, en }
  return existing?.name.en ? { zh, en: existing.name.en } : { zh }
}

/** 表格里给的位置 → 底图原图像素；给不了（缺配准/超界）返回 null 并给出原因 */
function positionOf(
  row: RowInput,
  ctx: ImportContext,
): { pixel: { x: number; y: number } | null; issues: RowIssue[] } {
  const issues: RowIssue[] = []
  const { x: xText, y: yText } = row.pixelInput ?? { x: '', y: '' }
  const lngText = row.geo?.lng ?? ''
  const latText = row.geo?.lat ?? ''
  const pixelGiven = Boolean(xText || yText)
  const geoGiven = Boolean(lngText || latText)
  if (!pixelGiven && !geoGiven) return { pixel: null, issues }

  if (row.coordPartial) issues.push(issue('coord_partial', 'coord', '坐标缺一半'))
  else if (pixelGiven && (!xText || !yText))
    issues.push(issue('coord_partial', 'coord', '坐标缺一半'))
  else if (!pixelGiven && geoGiven && (!lngText || !latText))
    issues.push(issue('coord_partial', 'coord', '坐标缺一半'))

  if (pixelGiven) {
    const x = parsePixel(xText)
    const y = parsePixel(yText)
    if (x === null || y === null) {
      if (xText || yText) issues.push(issue('coord_invalid', 'coord', '坐标不是数字'))
      return { pixel: null, issues }
    }
    if (!ctx.frame) {
      issues.push(issue('coord_invalid', 'coord', '这个空间没有底图'))
      return { pixel: null, issues }
    }
    if (x < 0 || y < 0 || x > ctx.frame.width || y > ctx.frame.height) {
      issues.push(
        issue(
          'coord_range',
          'coord',
          '坐标越界',
          true,
          `底图 ${ctx.frame.width}×${ctx.frame.height}`,
        ),
      )
      return { pixel: null, issues }
    }
    return { pixel: { x: Math.round(x), y: Math.round(y) }, issues }
  }

  const lng = parseCoord(lngText)
  const lat = parseCoord(latText)
  if (lng === null || lat === null) {
    if (lngText || latText) issues.push(issue('coord_invalid', 'coord', '经纬度不是数字'))
    return { pixel: null, issues }
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    issues.push(issue('coord_range', 'coord', '经纬度越界'))
    return { pixel: null, issues }
  }
  if (!ctx.georef) {
    // 没配准：经纬度用不上，行转到待放（不阻塞，拖到图上就能入）
    issues.push(issue('no_georef', 'coord', '没有配准，拖到图上', false))
    return { pixel: null, issues }
  }
  try {
    const pixel = georefGeoToPixel(ctx.georef, lng, lat)
    if (!ctx.frame) {
      issues.push(issue('coord_invalid', 'coord', '这个空间没有底图'))
      return { pixel: null, issues }
    }
    if (pixel.x < 0 || pixel.y < 0 || pixel.x > ctx.frame.width || pixel.y > ctx.frame.height) {
      issues.push(
        issue(
          'coord_range',
          'coord',
          '坐标越界',
          true,
          `底图 ${ctx.frame.width}×${ctx.frame.height}`,
        ),
      )
      return { pixel: null, issues }
    }
    return { pixel: { x: Math.round(pixel.x), y: Math.round(pixel.y) }, issues }
  } catch {
    issues.push(issue('coord_invalid', 'coord', '配准算不出位置'))
    return { pixel: null, issues }
  }
}

/** 同名已有点位里挑目标：名称+坐标优先；没坐标的行只认唯一同名 */
function targetOf(
  row: RowInput,
  pixel: { x: number; y: number } | null,
  ctx: ImportContext,
): { target: Poi | null; matches: Poi[] } {
  const key = norm(row.name)
  if (!key) return { target: null, matches: [] }
  const sameName = ctx.pois.filter((poi) => norm(poi.name.zh) === key)
  if (row.targetId) {
    const picked = sameName.find((poi) => poi.id === row.targetId)
    if (picked) return { target: picked, matches: sameName }
  }
  if (pixel) {
    const exact = sameName.find((poi) => samePixel(poi.pixel, pixel))
    return { target: exact ?? null, matches: sameName }
  }
  if (sameName.length === 1) return { target: sameName[0] ?? null, matches: sameName }
  return { target: null, matches: sameName }
}

function payloadChanged(
  row: RowInput,
  typeId: string | null,
  pixel: { x: number; y: number } | null,
  existing: Poi,
  newType: string | null,
) {
  if (newType) return true
  if (!row.name.trim() || row.name.trim() !== existing.name.zh) return true
  if (row.enName.trim() && row.enName.trim() !== (existing.name.en ?? '')) return true
  if (row.typeName.trim() && typeId !== existing.typeId) return true
  if (pixel && !samePixel(pixel, existing.pixel)) return true
  if (row.aliasText.trim()) {
    const next = aliasesOf(row.aliasText)
    if (next.join('\u0000') !== existing.aliases.join('\u0000')) return true
  }
  if (row.code.trim() && row.code.trim() !== (existing.code ?? '')) return true
  if (row.intro.trim()) {
    const next = { zh: row.intro.trim() }
    if (next.zh !== (existing.intro?.zh ?? '')) return true
  }
  return false
}

/** 一批输入 → 逐行结论；表内重名要跨行看，所以统一在这里算 */
export function evaluateRows(inputs: readonly RowInput[], ctx: ImportContext): ImportRow[] {
  const nameCounts = new Map<string, number>()
  for (const input of inputs) {
    const key = norm(input.name)
    if (key) nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1)
  }
  const seen = new Set<string>()
  return inputs.map((input) => {
    const issues: RowIssue[] = []
    const key = norm(input.name)
    if (!key) issues.push(issue('missing_name', 'name', '缺名称'))
    else if ((nameCounts.get(key) ?? 0) > 1) {
      if (seen.has(key)) issues.push(issue('duplicate_in_file', 'row', '表里同名'))
      seen.add(key)
    }

    let typeId: string | null = null
    let newType: string | null = null
    if (input.typeName.trim()) {
      typeId = typeIdOf(input.typeName, ctx.types)
      if (!typeId) {
        newType = input.typeName.trim()
        issues.push(issue('type_new', 'type', '新分类', false, newType))
      }
    }

    if (input.floorText.trim()) {
      const floor = Number(numberText(input.floorText))
      if (!Number.isFinite(floor) || floor !== ctx.floor)
        issues.push(issue('floor_mismatch', 'floor', `不在 ${ctx.floor} 层`))
    }

    const position = positionOf(input, ctx)
    const pixel = position.pixel
    const { target, matches } = targetOf(input, pixel, ctx)
    // 已有点位按名称对上了：没配准只是不挪位置，沿用原位，不要再叫人拖
    issues.push(
      ...(target ? position.issues.filter((item) => item.code !== 'no_georef') : position.issues),
    )
    if (!input.typeName.trim() && target) typeId = target.typeId

    if (!pixel && !target && matches.length > 1)
      issues.push(issue('ambiguous_name', 'row', `同名点位有 ${matches.length} 个`))
    if (pixel && matches.length && !target)
      issues.push(issue('same_name_elsewhere', 'row', '同名点位在别处', false))

    const blocking = issues.some((item) => item.blocking) || !input.included
    let action: RowAction = 'blocked'
    if (!blocking) {
      if (target) {
        action = payloadChanged(input, typeId, pixel, target, newType) ? 'update' : 'unchanged'
      } else if (pixel) action = 'create'
      else action = 'draft'
    }

    return {
      ...input,
      pixel,
      typeId,
      newType,
      targetPixel: target ? { x: target.pixel.x, y: target.pixel.y } : null,
      matches: matches.map((poi) => ({ id: poi.id, name: poi.name.zh })),
      action,
      targetId: target?.id ?? null,
      targetName: target?.name.zh ?? null,
      issues,
    }
  })
}

export interface CreatePayload {
  spaceId: string
  name: I18nText
  pixel: { x: number; y: number }
  typeId?: string | null
  code?: string | null
  aliases?: string[]
  intro?: I18nText | null
}

export interface UpdatePayload {
  id: string
  expectedVersion: number
  name?: I18nText
  pixel?: { x: number; y: number }
  typeId?: string | null
  code?: string | null
  aliases?: string[]
  intro?: I18nText | null
}

export function createPayloadOf(
  row: ImportRow,
  ctx: ImportContext,
  existing?: Poi | null,
): CreatePayload {
  if (!row.pixel) throw new Error('没有位置，不能新建')
  const payload: CreatePayload = {
    spaceId: ctx.spaceId,
    name: nameOf(row, existing),
    pixel: row.pixel,
  }
  if (row.typeName.trim() && row.typeId) payload.typeId = row.typeId
  if (row.code.trim()) payload.code = row.code.trim()
  const aliases = aliasesOf(row.aliasText)
  if (aliases.length) payload.aliases = aliases
  if (row.intro.trim()) payload.intro = { zh: row.intro.trim() }
  return payload
}

/** 只带真正要改的字段；没有变化返回 null（幂等重导不会写一遍） */
export function updatePayloadOf(row: ImportRow, existing: Poi): UpdatePayload | null {
  const payload: UpdatePayload = { id: existing.id, expectedVersion: existing.version }
  let changed = false
  if (
    row.name.trim() &&
    (row.name.trim() !== existing.name.zh ||
      (row.enName.trim() && row.enName.trim() !== (existing.name.en ?? '')))
  ) {
    payload.name = nameOf(row, existing)
    changed = true
  }
  if (row.pixel && !samePixel(row.pixel, existing.pixel)) {
    payload.pixel = row.pixel
    changed = true
  }
  if (row.typeName.trim() && row.typeId !== existing.typeId) {
    payload.typeId = row.typeId
    changed = true
  }
  if (row.code.trim() && row.code.trim() !== (existing.code ?? '')) {
    payload.code = row.code.trim()
    changed = true
  }
  if (row.aliasText.trim()) {
    const aliases = aliasesOf(row.aliasText)
    if (aliases.join('\u0000') !== existing.aliases.join('\u0000')) {
      payload.aliases = aliases
      changed = true
    }
  }
  if (row.intro.trim() && row.intro.trim() !== (existing.intro?.zh ?? '')) {
    payload.intro = { zh: row.intro.trim() }
    changed = true
  }
  return changed ? payload : null
}

/** 主按钮上的数字：会新建或更新的行数（无变化、待放、阻塞都不算） */
export function writeCount(rows: readonly ImportRow[]): number {
  return rows.filter((row) => row.included && (row.action === 'create' || row.action === 'update'))
    .length
}

/** 这一行最该露出的问题：阻塞项优先；勾掉的行不再报错 */
export function leadIssue(row: ImportRow): RowIssue | null {
  if (!row.included) return null
  return (
    row.issues.find((item) => item.blocking) ??
    row.issues.find((item) => item.code === 'same_name_elsewhere') ??
    null
  )
}

export function statusText(row: ImportRow): string {
  if (!row.included) return '不入'
  const lead = leadIssue(row)
  if (lead) return lead.text
  const typeNote = row.newType ? ' · 新分类' : ''
  switch (row.action) {
    case 'create':
      return `新建${typeNote}`
    case 'update':
      return `更新已有${typeNote}`
    case 'unchanged':
      return '没有变化'
    case 'draft':
      return '拖到图上'
    default:
      return '不入'
  }
}
