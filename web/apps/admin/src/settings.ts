/**
 * 外观设置：主题（浅色 / 深色 / 护眼 / 跟随系统）、动效（跟随系统 / 减弱 / 完整）与工作台时段底色（开/关），存在 localStorage。
 * - 主题解析成明确的一种，写到 <html data-theme="light|dark|sepia">：
 *   跟随系统时按 prefers-color-scheme 解析成浅色或深色，系统变化时重新解析。
 *   不写「无属性」状态，避免共享 token 包的系统深色媒体查询在护眼模式下抢先生效。
 * - 动效写到 <html data-motion="reduce|full">（跟随系统时按 prefers-reduced-motion 解析）
 * - 时段底色写到 <html data-ambient="on|off">；真正的取色在 shell/ambient.ts（每分钟一次）
 * - index.html 的内联脚本在首帧前做同样的事，避免闪白。
 */
import { MOTION_ATTRIBUTE } from '@zhijing/tokens'
import type { MotionPreference } from '@zhijing/ui'
import { useSyncExternalStore } from 'react'

/** 后台实际可选的三种外观；system 表示跟随系统 */
export type Theme = 'light' | 'dark' | 'sepia'
export type ThemePreference = Theme | 'system'

export interface Settings {
  theme: ThemePreference
  motion: MotionPreference
  /** 工作台纸面是否随一天极淡换色（主题设置里的图标开关；默认开） */
  ambient: boolean
}

const KEYS = { theme: 'zj.theme', motion: 'zj.motion', ambient: 'zj.ambient' } as const
export const AMBIENT_ATTRIBUTE = 'data-ambient'
const THEMES: readonly ThemePreference[] = ['light', 'dark', 'sepia', 'system']
const MOTIONS: readonly MotionPreference[] = ['system', 'reduce', 'full']

/** 一按轮换的顺序：太阳（浅色）→ 叶子（护眼）→ 月（深色）→ 太阳 */
export const THEME_CYCLE: readonly Theme[] = ['light', 'sepia', 'dark']

/** 切主题时的短渐变时长（样式见 styles.css 的 html.zj-theme-fade） */
const FADE_MS = 220
const FADE_CLASS = 'zj-theme-fade'

function read(): Settings {
  const get = (k: string) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  }
  const theme = get(KEYS.theme) as ThemePreference | null
  const motion = get(KEYS.motion) as MotionPreference | null
  return {
    theme: theme && THEMES.includes(theme) ? theme : 'system',
    motion: motion && MOTIONS.includes(motion) ? motion : 'system',
    ambient: get(KEYS.ambient) !== 'off',
  }
}

let current: Settings =
  typeof window === 'undefined' ? { theme: 'system', motion: 'system', ambient: true } : read()
const listeners = new Set<() => void>()

const systemReduce = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const systemDark = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches

export function resolvedMotion(s: Settings = current): 'reduce' | 'full' {
  return s.motion === 'reduce' || (s.motion === 'system' && systemReduce()) ? 'reduce' : 'full'
}

/** 当前实际生效的外观（跟随系统时解析成浅色或深色，系统没有护眼档） */
export function resolvedTheme(s: Settings = current): Theme {
  if (s.theme === 'system') return systemDark() ? 'dark' : 'light'
  return s.theme
}

/** 下一档外观；从「跟随系统」出发时按当前解析结果往下轮换 */
export function nextTheme(preference: ThemePreference, resolved: Theme = resolvedTheme()): Theme {
  const from = preference === 'system' ? resolved : preference
  const i = THEME_CYCLE.indexOf(from)
  return THEME_CYCLE[(i + 1) % THEME_CYCLE.length] ?? 'light'
}

function fadeTheme(root: HTMLElement, reduce: boolean): void {
  if (reduce) return
  root.classList.add(FADE_CLASS)
  window.setTimeout(() => root.classList.remove(FADE_CLASS), FADE_MS)
}

const THEME_CHROME: Record<Theme, string> = {
  light: '#F7F4EE', // check-styles-ignore 地址栏颜色与三套主题的页面底同值（meta 标签只认字面值）
  sepia: '#F0E8D6', // check-styles-ignore 同上
  dark: '#12110F', // check-styles-ignore 同上
}

export function applySettings(s: Settings = current, animate = false): void {
  const root = document.documentElement
  const theme = resolvedTheme(s)
  if (root.getAttribute('data-theme') !== theme) root.setAttribute('data-theme', theme)
  root.setAttribute(MOTION_ATTRIBUTE, resolvedMotion(s))
  root.setAttribute(AMBIENT_ATTRIBUTE, s.ambient ? 'on' : 'off')
  // 地址栏颜色跟页面底一致（首帧脚本也做同一件事）
  const chrome = document.querySelector('meta[name="theme-color"]')
  if (chrome) chrome.setAttribute('content', THEME_CHROME[theme])
  if (animate) fadeTheme(root, resolvedMotion(s) === 'reduce')
}

export function updateSettings(patch: Partial<Settings>): void {
  const themeChanged = patch.theme !== undefined && patch.theme !== current.theme
  current = { ...current, ...patch }
  try {
    localStorage.setItem(KEYS.theme, current.theme)
    localStorage.setItem(KEYS.motion, current.motion)
    localStorage.setItem(KEYS.ambient, current.ambient ? 'on' : 'off')
  } catch {}
  applySettings(current, themeChanged)
  for (const l of listeners) l()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  // 跟随系统时，系统设置变化也要重新解析
  const mqls = [
    window.matchMedia('(prefers-reduced-motion: reduce)'),
    window.matchMedia('(prefers-color-scheme: dark)'),
  ]
  const onChange = () => {
    // 系统外观变了：存下来的偏好没变（还是 system），但解析结果变了。
    // useSyncExternalStore 用 Object.is 比快照，同一个 current 对象不会触发重渲染，
    // 顶栏图标就会停在旧外观、点一下看着没反应。换一个快照对象让订阅方重算。
    current = { ...current }
    applySettings(current)
    listener()
  }
  for (const m of mqls) m.addEventListener('change', onChange)
  return () => {
    listeners.delete(listener)
    for (const m of mqls) m.removeEventListener('change', onChange)
  }
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  )
}

/** 当前实际生效的主题（跟随系统时解析成浅/深），给色板显示色值用 */
export function useResolvedTheme(): Theme {
  const s = useSettings()
  return resolvedTheme(s)
}
