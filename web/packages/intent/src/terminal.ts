import { permissionCatalog } from '@zhijing/contract'
import { parseChineseNumber } from './time.js'
import type { ActionDef, EntityRecord, EntityRef, Intent, IntentContext } from './types.js'

/**
 * 「把韶山终端改成浅色主题」「闲置时间改成 90 秒」：终端外观定制的一句话设置。
 * 只认几类明确的设置（主题、闲置 / 进屏保时长、品牌色、字体档、大按钮布局），value 是一份定制覆盖的 JSON
 * （键是叶子路径，如 {"theme.mode":"light"}）；执行时打开外观编辑器把它填进草稿，由人看预览后保存、发布。
 * 说了「终端 / 导览屏 / 大屏 / 一体机」才把主题当成终端的（否则是后台自己的主题）；闲置、屏保、品牌色只属于终端。
 */
const TERMINAL_WORD = /终端|导览屏|大屏|一体机|屏幕/
const NUM = '([0-9]+|[一二两三四五六七八九十]+)'

interface Setting {
  patch: Record<string, unknown>
  label: string
  /** 不说「终端」也能认出是终端设置 */
  terminalOnly: boolean
}

function seconds(raw: string, unit: string): number | undefined {
  const n = parseChineseNumber(raw)
  if (n === undefined) return undefined
  return /分/.test(unit) ? n * 60 : n
}

function matchSetting(text: string): Setting | null {
  const attract = new RegExp(
    `(?:进屏保|屏保)[^0-9一二两三四五六七八九十]*${NUM}\\s*(秒|分钟|分)`,
  ).exec(text)
  if (attract) {
    const s = seconds(attract[1] as string, attract[2] as string)
    if (s)
      return {
        patch: { 'idle.attractSeconds': s },
        label: `回首页后 ${s} 秒进屏保`,
        terminalOnly: true,
      }
  }
  const idle = new RegExp(
    `(?:闲置|无操作|没人操作|空闲)[^0-9一二两三四五六七八九十]*${NUM}\\s*(秒|分钟|分)`,
  ).exec(text)
  if (idle) {
    const s = seconds(idle[1] as string, idle[2] as string)
    if (s)
      return { patch: { 'idle.homeSeconds': s }, label: `闲置 ${s} 秒回首页`, terminalOnly: true }
  }
  const color = /品牌色[^#]*(#[0-9a-fA-F]{6})/.exec(text)
  if (color) {
    const hex = (color[1] as string).toUpperCase()
    return { patch: { 'theme.brandColor': hex }, label: `品牌色改为 ${hex}`, terminalOnly: true }
  }
  if (/大按钮/.test(text))
    return {
      patch: { 'layout.portrait': 'large', 'layout.landscape': 'large' },
      label: '布局改为大按钮',
      terminalOnly: true,
    }
  if (/特大字/.test(text))
    return { patch: { 'theme.fontScale': 'xlarge' }, label: '字体改为特大字', terminalOnly: false }
  if (/大字/.test(text))
    return { patch: { 'theme.fontScale': 'large' }, label: '字体改为大字', terminalOnly: false }
  if (/按时段|分时段|定时切换/.test(text) && /主题|深浅|浅色|深色/.test(text))
    return { patch: { 'theme.mode': 'timed' }, label: '主题按时段切换', terminalOnly: false }
  if (/浅色|墨白|亮色|日间|白天/.test(text) && /主题|色|模式/.test(text))
    return { patch: { 'theme.mode': 'light' }, label: '主题改为墨白浅色', terminalOnly: false }
  if (/深色|黛蓝|暗色|夜间/.test(text) && /主题|色|模式/.test(text))
    return { patch: { 'theme.mode': 'dark' }, label: '主题改为黛蓝深色', terminalOnly: false }
  return null
}

const LABELS: Record<string, (v: unknown) => string> = {
  'theme.mode': (v) =>
    v === 'light' ? '主题改为墨白浅色' : v === 'dark' ? '主题改为黛蓝深色' : '主题按时段切换',
  'idle.homeSeconds': (v) => `闲置 ${v} 秒回首页`,
  'idle.attractSeconds': (v) => `回首页后 ${v} 秒进屏保`,
  'theme.brandColor': (v) => `品牌色改为 ${v}`,
  'layout.portrait': () => '布局改为大按钮',
  'theme.fontScale': (v) =>
    v === 'xlarge' ? '字体改为特大字' : v === 'large' ? '字体改为大字' : '字体改为标准字',
}

/** value（定制覆盖 JSON）→ 给人看的说法：「主题改为墨白浅色」 */
export function terminalValueLabel(value: string): string {
  try {
    const patch = JSON.parse(value) as Record<string, unknown>
    const [key, v] = Object.entries(patch)[0] ?? []
    return (key && LABELS[key]?.(v)) || '修改外观'
  } catch {
    return '修改外观'
  }
}

const toRef = (e: EntityRecord): EntityRef => ({ type: e.type, id: e.id, name: e.name })

/** 句子里提到的项目：全名、别名，或名称的前几个字（「韶山终端」→ 韶山市旅游区） */
function findProject(text: string, entities: readonly EntityRecord[]): EntityRecord | undefined {
  const projects = entities.filter((e) => e.type === 'project')
  const full = projects.find(
    (p) => text.includes(p.name) || (p.aliases ?? []).some((a) => a && text.includes(a)),
  )
  if (full) return full
  let best: { p: EntityRecord; len: number } | undefined
  for (const p of projects)
    for (let len = Math.min(p.name.length - 1, 6); len >= 2; len--)
      if (text.includes(p.name.slice(0, len))) {
        if (!best || len > best.len) best = { p, len }
        break
      }
  return best?.p
}

export function parseTerminalCustomize(
  text: string,
  ctx: IntentContext,
  catalog: readonly ActionDef[],
): Intent | null {
  const def = catalog.find((d) => d.id === 'terminal.customize')
  if (!def) return null
  const setting = matchSetting(text)
  if (!setting) return null
  if (!setting.terminalOnly && !TERMINAL_WORD.test(text)) return null
  const device = ctx.entities.find((e) => e.type === 'device' && text.includes(e.name))
  const projectEntity =
    findProject(text, ctx.entities) ??
    (device?.projectId
      ? ctx.entities.find((e) => e.type === 'project' && e.id === device.projectId)
      : undefined)
  const project = projectEntity ? toRef(projectEntity) : ctx.currentProject
  const where = device ? `「${device.name}」` : project ? `${project.name}的终端` : '终端'
  return {
    action: def.id,
    verb: 'set',
    object: def.object,
    slots: {
      value: JSON.stringify(setting.patch),
      ...(project ? { project } : {}),
      ...(device ? { device: toRef(device) } : {}),
    },
    confidence: 0.95,
    explanation: `把${where}${setting.label}（先进外观编辑器看预览，发布后下发）`,
    sources: ['rules'],
    ...(def.permission && !ctx.permissions.has(def.permission)
      ? {
          denied: `当前角色没有「${permissionCatalog[def.permission as keyof typeof permissionCatalog] ?? def.permission}」权限`,
        }
      : {}),
  }
}
