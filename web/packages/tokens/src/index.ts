/**
 * @zhijing/tokens：墨白 MONO 设计 token 的 TS 入口。
 *
 * - 样式：`import '@zhijing/tokens/tokens.css'`（CSS 变量，含浅/深主题与"减弱动效"）
 * - Tailwind 4：`@import '@zhijing/tokens/tailwind.css'`（只含 token 的 @theme 映射）
 * - 代码里要用值（动效、画布、图表）时从这里取常量；要随主题变化时用 cssVar。
 */
import { type Theme, themes } from './generated/tokens.ts'

export * from './generated/tokens.ts'

/** <html data-theme> 的取值；system 表示不写属性、跟随系统 */
export type ThemePreference = Theme | 'system'

export const THEME_ATTRIBUTE = 'data-theme'
export const MOTION_ATTRIBUTE = 'data-motion'

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (themes as readonly string[]).includes(value)
}

/** 能挂主题属性的元素（通常是 document.documentElement）；不依赖 DOM 类型库 */
export interface ThemeRoot {
  setAttribute(name: string, value: string): void
  removeAttribute(name: string): void
}

/** 把主题偏好写到根元素上。system → 移除属性，交给 prefers-color-scheme。 */
export function applyTheme(preference: ThemePreference, root: ThemeRoot): void {
  if (preference === 'system') root.removeAttribute(THEME_ATTRIBUTE)
  else root.setAttribute(THEME_ATTRIBUTE, preference)
}
