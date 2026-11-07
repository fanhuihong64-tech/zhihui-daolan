/**
 * 外观设置：主题（浅/深/跟随系统）与动效（跟随系统/减弱/完整），存在 localStorage。
 * - 主题写到 <html data-theme>（跟随系统时移除属性，交给 prefers-color-scheme）
 * - 动效写到 <html data-motion="reduce|full">（跟随系统时按 prefers-reduced-motion 解析）
 * index.html 的内联脚本在首帧前做同样的事，避免闪白。
 */
import { applyTheme, MOTION_ATTRIBUTE, type ThemePreference } from '@zhijing/tokens'
import type { MotionPreference } from '@zhijing/ui'
import { useSyncExternalStore } from 'react'

export interface Settings {
  theme: ThemePreference
  motion: MotionPreference
}

const KEYS = { theme: 'zj.theme', motion: 'zj.motion' } as const
const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system']
const MOTIONS: readonly MotionPreference[] = ['system', 'reduce', 'full']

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
  }
}

let current: Settings =
  typeof window === 'undefined' ? { theme: 'system', motion: 'system' } : read()
const listeners = new Set<() => void>()

const systemReduce = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const systemDark = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches

export function resolvedMotion(s: Settings = current): 'reduce' | 'full' {
  return s.motion === 'reduce' || (s.motion === 'system' && systemReduce()) ? 'reduce' : 'full'
}

export function resolvedTheme(s: Settings = current): 'light' | 'dark' {
  if (s.theme === 'system') return systemDark() ? 'dark' : 'light'
  return s.theme
}

export function applySettings(s: Settings = current): void {
  const root = document.documentElement
  applyTheme(s.theme, root)
  root.setAttribute(MOTION_ATTRIBUTE, resolvedMotion(s))
}

export function updateSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch }
  try {
    localStorage.setItem(KEYS.theme, current.theme)
    localStorage.setItem(KEYS.motion, current.motion)
  } catch {}
  applySettings(current)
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
export function useResolvedTheme(): 'light' | 'dark' {
  const s = useSettings()
  return resolvedTheme(s)
}
