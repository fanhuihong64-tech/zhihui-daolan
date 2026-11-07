import { breakpoint } from '@zhijing/tokens'
import { useSyncExternalStore } from 'react'

function subscribe(query: string) {
  return (onChange: () => void) => {
    if (typeof window === 'undefined' || !window.matchMedia) return () => {}
    const mql = window.matchMedia(query)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }
}

/** 订阅媒体查询；不支持 matchMedia 的环境（SSR、测试）返回 fallback */
export function useMediaQuery(query: string, fallback = false): boolean {
  return useSyncExternalStore(
    subscribe(query),
    () =>
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia(query).matches
        : fallback,
    () => fallback,
  )
}

export type Breakpoint = 'mobile' | 'tablet' | 'desktop'

/** 当前断点：手机 <768 · 平板 768–1279 · PC ≥1280（数值来自 tokens） */
export function useBreakpoint(): Breakpoint {
  const tablet = useMediaQuery(`(min-width: ${breakpoint.tablet}px)`, true)
  const desktop = useMediaQuery(`(min-width: ${breakpoint.desktop}px)`, true)
  return desktop ? 'desktop' : tablet ? 'tablet' : 'mobile'
}
