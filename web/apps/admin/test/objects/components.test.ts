// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Card, Grip, ObjButton, Slot, StepDot, Surface } from '../../src/objects/components.tsx'

/**
 * 基件单测：状态属性、禁用不可点、危险按钮按住 1 秒、松手取消、抓手件拖进凹槽。
 * 放在 test/objects（admin 的默认 include 只收 test 目录下的 .test.ts），所以用 createElement 而不是 JSX；
 * 不引 @testing-library（admin 没装），直接在 jsdom 里用 react-dom/client 渲染并派发原生事件。
 */
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'elementFromPoint')
})

function render(node: ReactNode) {
  act(() => root.render(node))
}

function pointer(target: Element, type: string, x = 0, y = 0) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y,
  })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  act(() => {
    target.dispatchEvent(event)
  })
}

const one = (selector: string) => {
  const el = container.querySelector(selector)
  if (!el) throw new Error(`没有找到 ${selector}`)
  return el
}

describe('物件基件', () => {
  it('五种物件与 StepDot 生成，并接受强制状态', () => {
    render(
      h(
        'div',
        null,
        h(Surface, { state: 'active' }, '纸面'),
        h(Card, { state: 'hover' }, '卡片'),
        h(ObjButton, { variant: 'secondary', state: 'active' }, '按钮'),
        h(Grip, { id: 'g1', state: 'active' }, '抓手件'),
        h(Slot, { id: 's1', state: 'over' }, '凹槽'),
        h(StepDot, { status: 'current' }),
      ),
    )

    expect(container.textContent).toContain('纸面')
    expect(one('.zj-obj-surface').getAttribute('data-state')).toBe('active')
    expect(one('.zj-obj-card').getAttribute('data-state')).toBe('hover')
    expect(one('.zj-obj-btn').getAttribute('data-state')).toBe('active')
    expect(one('.zj-obj-grip').getAttribute('data-state')).toBe('active')
    expect(one('.zj-obj-slot').getAttribute('data-state')).toBe('over')
    expect(one('.zj-obj-step').getAttribute('data-status')).toBe('current')
  })

  it('禁用的卡片与按钮点不动', () => {
    const onClick = vi.fn()
    render(
      h(
        'div',
        null,
        h(Card, { disabled: true, onClick }, '卡片'),
        h(ObjButton, { disabled: true, onPress: onClick }, '按钮'),
      ),
    )

    expect(one('.zj-obj-card').getAttribute('data-state')).toBe('disabled')
    expect(one('.zj-obj-btn').getAttribute('data-state')).toBe('disabled')
    act(() => one('.zj-obj-card').dispatchEvent(new MouseEvent('click', { bubbles: true })))
    act(() => one('.zj-obj-btn').dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('三种按钮禁用时都带 disabled 与 aria-disabled，且不带透明度 / 渐变类', () => {
    render(
      h(
        'div',
        null,
        h(ObjButton, { variant: 'primary', disabled: true }, '发布'),
        h(ObjButton, { variant: 'secondary', disabled: true }, '预览'),
        h(ObjButton, { variant: 'danger', disabled: true }, '移除'),
      ),
    )

    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.zj-obj-btn')]
    expect(buttons).toHaveLength(3)
    for (const button of buttons) {
      expect(button.disabled).toBe(true)
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.getAttribute('data-state')).toBe('disabled')
      expect(button.className).not.toMatch(/opacity|gradient/)
    }
  })

  it('禁用的卡片与抓手件不给出可按 / 可拖的反馈', () => {
    render(
      h(
        'div',
        null,
        h(Card, { disabled: true }, '卡片'),
        h(Grip, { id: 'g1', disabled: true }, '导览屏-01'),
      ),
    )
    const card = one('.zj-obj-card')
    const grip = one('.zj-obj-grip')

    pointer(card, 'pointerdown')
    expect(card.getAttribute('data-state')).toBe('disabled')
    pointer(grip, 'pointerdown', 0, 0)
    pointer(grip, 'pointermove', 24, 16)
    expect(grip.getAttribute('data-state')).toBe('disabled')
    expect(grip.getAttribute('data-dragging')).toBeNull()
    expect(grip.getAttribute('style') ?? '').not.toContain('--zj-drag-x')
    expect(grip.getAttribute('aria-disabled')).toBe('true')
  })

  it('禁用的危险按钮不渲染按住进度轨', () => {
    render(h(ObjButton, { variant: 'danger', disabled: true }, '移除'))
    expect(container.querySelector('.zj-obj-btn__hold')).toBeNull()
    expect(container.querySelector('.zj-obj-btn__hold-fill')).toBeNull()
    expect(one('.zj-obj-btn').getAttribute('data-state')).toBe('disabled')
  })

  it('可用的危险按钮仍带按住进度轨', () => {
    render(h(ObjButton, { variant: 'danger' }, '移除'))
    expect(one('.zj-obj-btn__hold')).not.toBeNull()
    expect(one('.zj-obj-btn__hold-fill')).not.toBeNull()
  })

  it('禁用样式是平块：不整体降透明度、无渐变 / 厚度 / 影 / 按压位移', () => {
    const css = readFileSync(join(import.meta.dirname, '../../src/objects/components.css'), 'utf8')
    const block = (selector: string) => {
      const start = css.indexOf(`${selector} {`)
      if (start < 0) throw new Error(`没有找到 ${selector}`)
      return css.slice(start, css.indexOf('}', start))
    }

    for (const selector of [
      '.zj-obj-btn[data-state="disabled"],\n.zj-obj-btn:disabled',
      '.zj-obj-card[data-state="disabled"]',
      '.zj-obj-grip[data-state="disabled"]',
      '.zj-obj-slot[data-state="disabled"]',
    ]) {
      const rule = block(selector)
      expect(rule, selector).not.toMatch(/opacity:/)
      expect(rule, selector).toContain('var(--zj-obj-disabled-face)')
      expect(rule, selector).toContain('box-shadow: none')
      expect(rule, selector).toContain('transform: none')
    }

    const button = block('.zj-obj-btn[data-state="disabled"],\n.zj-obj-btn:disabled')
    expect(button).toContain('background-image: none')
    expect(button).toContain('color: var(--zj-obj-disabled-ink)')
    expect(css).not.toMatch(/opacity: 0\.45/)
  })

  it('危险按钮按住 1 秒才执行', () => {
    vi.useFakeTimers()
    const onPress = vi.fn()
    render(h(ObjButton, { variant: 'danger', holdMs: 1000, onPress }, '移除'))
    const button = one('.zj-obj-btn')

    pointer(button, 'pointerdown')
    expect(button.getAttribute('data-holding')).toBe('true')
    act(() => vi.advanceTimersByTime(999))
    expect(onPress).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(onPress).toHaveBeenCalledTimes(1)
    expect(button.getAttribute('data-holding')).toBeNull()
  })

  it('危险按钮松手就回退', () => {
    vi.useFakeTimers()
    const onPress = vi.fn()
    render(h(ObjButton, { variant: 'danger', holdMs: 1000, onPress }, '移除'))
    const button = one('.zj-obj-btn')

    pointer(button, 'pointerdown')
    act(() => vi.advanceTimersByTime(900))
    pointer(button, 'pointerup')
    expect(button.getAttribute('data-holding')).toBeNull()
    act(() => vi.advanceTimersByTime(5000))
    expect(onPress).not.toHaveBeenCalled()
  })

  it('抓手件拖进凹槽触发 onDrop，拖近时凹槽亮起', () => {
    const onDrop = vi.fn()
    render(
      h(
        'div',
        null,
        h(Grip, { id: 'g1', onDrop }, '导览屏-01'),
        h(Slot, { id: 'shaoshan' }, '韶山红色记忆城'),
      ),
    )
    const grip = one('.zj-obj-grip')
    const slot = one('.zj-obj-slot')
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => slot,
    })

    pointer(grip, 'pointerdown', 0, 0)
    pointer(grip, 'pointermove', 24, 16)
    expect(slot.getAttribute('data-state')).toBe('over')
    pointer(grip, 'pointerup', 24, 16)
    expect(onDrop).toHaveBeenCalledWith('shaoshan')
    expect(slot.getAttribute('data-state')).toBeNull()
  })
})
