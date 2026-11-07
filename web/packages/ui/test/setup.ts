import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'
import { afterEach } from 'vitest'

// 测试里不等动画：Motion 直接跳到终点
MotionGlobalConfig.skipAnimations = true

afterEach(() => cleanup())

// jsdom 缺的浏览器 API（Radix 浮层与虚拟滚动会用到）
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: /min-width: (768|1280)px/.test(query),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.setPointerCapture ??= () => {}
Element.prototype.releasePointerCapture ??= () => {}

// 虚拟滚动读取滚动容器的 clientWidth / clientHeight；jsdom 全是 0。只给表格视口一个 1024×400 的尺寸
for (const [prop, value] of [
  ['clientHeight', 400],
  ['clientWidth', 1024],
] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, {
    configurable: true,
    get(this: HTMLElement) {
      return this.getAttribute('role') === 'grid' ? value : 0
    },
  })
}
