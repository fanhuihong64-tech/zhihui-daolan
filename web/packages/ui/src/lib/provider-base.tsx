import { type MotionPresets, presets } from '@zhijing/motion'
import { Tooltip } from 'radix-ui'
import { createContext, type ReactNode, useContext, useSyncExternalStore } from 'react'

/** 应用内动效设置：system 跟随系统，reduce 强制减弱，full 强制完整 */
export type MotionPreference = 'system' | 'reduce' | 'full'

export const MotionPreferenceContext = createContext<MotionPreference>('system')

/**
 * 系统「减弱动效」订阅（matchMedia 直读，不依赖 motion/react）：
 * 与 motion 的 useReducedMotion 同口径（prefers-reduced-motion），
 * 系统设置变化时组件重渲染。
 */
function subscribeSystemReduced(callback: () => void): () => void {
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
  mq.addEventListener('change', callback)
  return () => mq.removeEventListener('change', callback)
}
function systemReduced(): boolean {
  return typeof window !== 'undefined'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}
export function useSystemReducedMotion(): boolean {
  return useSyncExternalStore(subscribeSystemReduced, systemReduced, () => false)
}

/** 当前是否减弱动效 = 应用设置 reduce，或跟随系统且系统开启了"减弱动效" */
export function useReduceMotion(): boolean {
  const preference = useContext(MotionPreferenceContext)
  const system = useSystemReducedMotion()
  if (preference === 'reduce') return true
  if (preference === 'full') return false
  return system
}

/** 按当前动效设置取预设：presets(是否减弱) */
export function usePresets(): MotionPresets {
  return presets(useReduceMotion())
}

export interface ZjLightProviderProps {
  /** 应用内动效设置，默认跟随系统 */
  motion?: MotionPreference
  children: ReactNode
}

/**
 * 组件库根（轻量版，R10-4）：动效偏好上下文与 Tooltip 延迟——不装
 * motion/react，也不装 Toast（Toast 的进出场动画本身依赖 motion）。
 * 登录/找回密码页用它：这两页不用 Toast、没有任何 motion 组件，
 * 整包 motion（约 45KB 压缩）不该进登录首屏。完整版 ZjProvider 在此
 * 之上再包 MotionConfig 与 Toast，外壳（登录后）使用。
 * <html data-motion> 由应用负责写，CSS 动效（styles.css）随它降级。
 */
export function ZjLightProvider({ motion = 'system', children }: ZjLightProviderProps) {
  return (
    <MotionPreferenceContext.Provider value={motion}>
      <Tooltip.Provider delayDuration={400} skipDelayDuration={200}>
        {children}
      </Tooltip.Provider>
    </MotionPreferenceContext.Provider>
  )
}
