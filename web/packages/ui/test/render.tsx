import { type RenderOptions, render } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { type MotionPreference, ZjProvider } from '../src/index.ts'

/** 在 ZjProvider 里渲染（默认减弱动效，结果稳定） */
export function renderUi(
  ui: ReactElement,
  { motion = 'reduce', ...options }: RenderOptions & { motion?: MotionPreference } = {},
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ZjProvider motion={motion}>{children}</ZjProvider>
  )
  return render(ui, { wrapper, ...options })
}
