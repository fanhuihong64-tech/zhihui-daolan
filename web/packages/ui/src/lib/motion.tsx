import { type MotionPresets, motionConfig, presets } from '@zhijing/motion'
import { MotionConfig, useReducedMotion } from 'motion/react'
import { Tooltip } from 'radix-ui'
import { createContext, type ReactNode, useContext } from 'react'
import { ToastProvider } from '../toast.tsx'

/** 应用内动效设置：system 跟随系统，reduce 强制减弱，full 强制完整 */
export type MotionPreference = 'system' | 'reduce' | 'full'

const MotionPreferenceContext = createContext<MotionPreference>('system')

export interface ZjProviderProps {
  /** 应用内动效设置，默认跟随系统 */
  motion?: MotionPreference
  children: ReactNode
}

/**
 * 组件库根：MotionConfig（{...motionConfig}，应用设置覆盖系统）、Tooltip 延迟、Toast 队列。
 * <html data-motion> 由应用负责写，组件里的 CSS 动效（styles.css）随它降级。
 */
export function ZjProvider({ motion = 'system', children }: ZjProviderProps) {
  const reducedMotion = motion === 'system' ? 'user' : motion === 'reduce' ? 'always' : 'never'
  return (
    <MotionPreferenceContext.Provider value={motion}>
      <MotionConfig {...motionConfig} reducedMotion={reducedMotion}>
        <Tooltip.Provider delayDuration={400} skipDelayDuration={200}>
          <ToastProvider>{children}</ToastProvider>
        </Tooltip.Provider>
      </MotionConfig>
    </MotionPreferenceContext.Provider>
  )
}

/** 当前是否减弱动效 = 应用设置 reduce，或跟随系统且系统开启了"减弱动效" */
export function useReduceMotion(): boolean {
  const preference = useContext(MotionPreferenceContext)
  const system = useReducedMotion()
  if (preference === 'reduce') return true
  if (preference === 'full') return false
  return Boolean(system)
}

/** 按当前动效设置取预设：presets(useReducedMotion() || 设置) */
export function usePresets(): MotionPresets {
  return presets(useReduceMotion())
}
