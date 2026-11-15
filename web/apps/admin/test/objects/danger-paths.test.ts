// @vitest-environment jsdom
import { Dialog, Sheet, ZjProvider } from '@zhijing/ui'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ObjButton } from '../../src/objects/components.tsx'

/**
 * 一条危险路径只有一道门，且这道门一律是「按住 1 秒」：
 * - 直接执行的删除（批量删点位、删路段）按住才执行；
 * - 抽屉（Sheet）里再开确认框（Dialog）时也必须能按住，弹窗抢焦点不能把计时取消。
 */
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  // admin 的 jsdom 没有 matchMedia；ZjProvider 会读系统「减弱动效」偏好
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

function render(node: ReactNode) {
  act(() => {
    root.render(node)
  })
}

function pointer(target: Element, type: string, related?: Element) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...(related ? { relatedTarget: related } : {}),
  })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  act(() => {
    target.dispatchEvent(event)
  })
}

describe('危险路径只有一道门', () => {
  it('直接执行的删除：短按不执行，按住满 1 秒才执行', () => {
    vi.useFakeTimers()
    const onPress = vi.fn()
    render(h(ObjButton, { variant: 'danger', onPress }, '删除这 3 个点位'))
    const button = container.querySelector('.zj-obj-btn')
    if (!(button instanceof HTMLButtonElement)) throw new Error('没有找到危险按钮')

    pointer(button, 'pointerdown')
    act(() => vi.advanceTimersByTime(800))
    pointer(button, 'pointerup')
    act(() => vi.advanceTimersByTime(2000))
    expect(onPress).not.toHaveBeenCalled()

    pointer(button, 'pointerdown')
    act(() => vi.advanceTimersByTime(1000))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('抽屉里再开确认框：按住 1 秒触发，中途被弹窗抢焦点也不取消', () => {
    vi.useFakeTimers()
    const onPress = vi.fn()
    render(
      h(ZjProvider, {
        motion: 'reduce',
        children: h(Sheet, {
          open: true,
          onOpenChange: () => {},
          title: '设备详情',
          children: h(Dialog, {
            open: true,
            onOpenChange: () => {},
            title: '退役「东门导览屏」？',
            description: '解绑设备位并吊销凭据',
            footer: h(ObjButton, { variant: 'danger', onPress }, '退役'),
          }),
        }),
      }),
    )
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent === '退役')
    if (!(button instanceof HTMLButtonElement)) throw new Error('没有找到嵌套的危险按钮')

    pointer(button, 'pointerdown')
    // 模拟 Sheet / Dialog 的 FocusScope 抢焦点
    act(() => {
      button.blur()
    })
    act(() => vi.advanceTimersByTime(800))
    pointer(button, 'pointerup')
    act(() => vi.advanceTimersByTime(2000))
    expect(onPress).not.toHaveBeenCalled()

    pointer(button, 'pointerdown')
    act(() => {
      button.blur()
    })
    act(() => vi.advanceTimersByTime(1000))
    expect(onPress).toHaveBeenCalledTimes(1)
    pointer(button, 'pointerup')
  })

  it('抽屉里再开确认框：键盘按住空格满 1 秒也触发，提前松开不触发', () => {
    vi.useFakeTimers()
    const onPress = vi.fn()
    render(
      h(ZjProvider, {
        motion: 'reduce',
        children: h(Sheet, {
          open: true,
          onOpenChange: () => {},
          title: '设备详情',
          children: h(Dialog, {
            open: true,
            onOpenChange: () => {},
            title: '退役「东门导览屏」？',
            footer: h(ObjButton, { variant: 'danger', onPress }, '退役'),
          }),
        }),
      }),
    )
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent === '退役')
    if (!(button instanceof HTMLButtonElement)) throw new Error('没有找到嵌套的危险按钮')

    act(() => {
      button.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      )
    })
    act(() => vi.advanceTimersByTime(700))
    act(() => {
      button.dispatchEvent(
        new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }),
      )
    })
    act(() => vi.advanceTimersByTime(1000))
    expect(onPress).not.toHaveBeenCalled()

    act(() => {
      button.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      )
    })
    act(() => vi.advanceTimersByTime(1000))
    expect(onPress).toHaveBeenCalledTimes(1)
    act(() => {
      button.dispatchEvent(
        new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }),
      )
    })
  })
})
