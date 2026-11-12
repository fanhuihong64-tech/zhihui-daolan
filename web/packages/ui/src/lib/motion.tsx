import { motionConfig } from '@zhijing/motion'
import { MotionConfig } from 'motion/react'
import { Tooltip } from 'radix-ui'
import type { ReactNode } from 'react'
import { ToastProvider } from '../toast.tsx'
import { type MotionPreference, MotionPreferenceContext } from './provider-base.tsx'

export {
  type MotionPreference,
  MotionPreferenceContext,
  usePresets,
  useReduceMotion,
  useSystemReducedMotion,
  ZjLightProvider,
  type ZjLightProviderProps,
} from './provider-base.tsx'

export interface ZjProviderProps {
  /** 应用内动效设置，默认跟随系统 */
  motion?: MotionPreference
  children: ReactNode
}

/**
 * 组件库根（完整版）：MotionConfig（{...motionConfig}，应用设置覆盖系统）、
 * Tooltip 延迟、Toast 队列。MotionConfig 与 Toast 都依赖 motion/react，
 * 只在登录后的外壳里用；登录/找回密码页用 ZjLightProvider（R10-4），
 * 免得整包 motion 进登录首屏。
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
