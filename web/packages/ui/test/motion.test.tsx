import { renderHook } from '@testing-library/react'
import { presets } from '@zhijing/motion'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { type MotionPreference, usePresets, useReduceMotion, ZjProvider } from '../src/index.ts'

const wrap =
  (motion: MotionPreference) =>
  ({ children }: { children: ReactNode }) => <ZjProvider motion={motion}>{children}</ZjProvider>

describe('ZjProvider 动效设置', () => {
  it('reduce：取减弱预设（按压不缩放、只淡入）', () => {
    const { result } = renderHook(() => ({ reduce: useReduceMotion(), p: usePresets() }), {
      wrapper: wrap('reduce'),
    })
    expect(result.current.reduce).toBe(true)
    expect(result.current.p).toBe(presets(true))
    expect(result.current.p.press.whileTap).toEqual({})
  })

  it('full：即使系统要求减弱也取完整预设', () => {
    const { result } = renderHook(() => useReduceMotion(), { wrapper: wrap('full') })
    expect(result.current).toBe(false)
  })

  it('system：跟随系统（测试环境默认不减弱）', () => {
    const { result } = renderHook(() => usePresets(), { wrapper: wrap('system') })
    expect(result.current).toBe(presets(false))
  })
})
