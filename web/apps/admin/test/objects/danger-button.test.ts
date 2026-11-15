// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '../../src/objects/button.tsx'

/**
 * 危险按钮的按住语义（第七件）：admin 的 Button 封装必须把 danger 的 onClick 接到按住 1 秒后执行，
 * 指针与键盘都算；非 danger 仍是单击即执行。测试不引 @testing-library（admin 没装）。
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
})

function render(node: ReactNode) {
  act(() => root.render(node))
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

function key(target: Element, type: 'keydown' | 'keyup', key: string, repeat = false) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent(type, { key, repeat, bubbles: true, cancelable: true }))
  })
}

const buttonOf = () => {
  const el = container.querySelector('.zj-obj-btn')
  if (!(el instanceof HTMLButtonElement)) throw new Error('没有找到物件按钮')
  return el
}

describe('危险按钮按住 1 秒', () => {
  it('按住满 1 秒才执行 onClick，并把按下时的事件交给调用方', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    render(h(Button, { variant: 'danger', onClick }, '退役'))
    const button = buttonOf()

    pointer(button, 'pointerdown')
    expect(button.getAttribute('data-holding')).toBe('true')
    act(() => vi.advanceTimersByTime(999))
    expect(onClick).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(onClick).toHaveBeenCalledTimes(1)
    const event = onClick.mock.calls[0]?.[0] as {
      currentTarget: EventTarget | null
      preventDefault: () => void
      defaultPrevented: boolean
    }
    expect(event.currentTarget).toBe(button)
    expect(typeof event.preventDefault).toBe('function')
    expect(button.getAttribute('data-holding')).toBeNull()
  })

  it('不满 1 秒松手不执行', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    render(h(Button, { variant: 'danger', onClick }, '退役'))
    const button = buttonOf()

    pointer(button, 'pointerdown')
    act(() => vi.advanceTimersByTime(900))
    pointer(button, 'pointerup')
    act(() => vi.advanceTimersByTime(5000))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('按住中途移出或 pointercancel 不执行', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    render(h(Button, { variant: 'danger', onClick }, '退役'))
    const button = buttonOf()

    pointer(button, 'pointerdown')
    act(() => vi.advanceTimersByTime(500))
    // React 从 pointerout 合成 onPointerLeave；relatedTarget 指向按钮外
    pointer(button, 'pointerout', document.body)
    act(() => vi.advanceTimersByTime(1000))
    expect(onClick).not.toHaveBeenCalled()

    pointer(button, 'pointerdown')
    act(() => vi.advanceTimersByTime(500))
    pointer(button, 'pointercancel')
    act(() => vi.advanceTimersByTime(1000))
    expect(onClick).not.toHaveBeenCalled()
  })

  it('空格按住满 1 秒执行，提前松开不执行', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    render(h(Button, { variant: 'danger', onClick }, '退役'))
    const button = buttonOf()

    key(button, 'keydown', ' ')
    act(() => vi.advanceTimersByTime(900))
    key(button, 'keyup', ' ')
    act(() => vi.advanceTimersByTime(1000))
    expect(onClick).not.toHaveBeenCalled()

    key(button, 'keydown', ' ')
    act(() => vi.advanceTimersByTime(1000))
    expect(onClick).toHaveBeenCalledTimes(1)
    key(button, 'keyup', ' ')
    act(() => vi.advanceTimersByTime(1000))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('回车按住满 1 秒执行', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    render(h(Button, { variant: 'danger', onClick }, '退役'))
    const button = buttonOf()

    key(button, 'keydown', 'Enter')
    act(() => vi.advanceTimersByTime(1000))
    expect(onClick).toHaveBeenCalledTimes(1)
    key(button, 'keyup', 'Enter')
  })

  it('按住时忽略键盘重复，进度不从头开始', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    render(h(Button, { variant: 'danger', onClick }, '退役'))
    const button = buttonOf()

    key(button, 'keydown', ' ')
    act(() => vi.advanceTimersByTime(600))
    key(button, 'keydown', ' ', true)
    act(() => vi.advanceTimersByTime(400))
    expect(onClick).toHaveBeenCalledTimes(1)
    key(button, 'keyup', ' ')
  })

  it('disabled 与 loading 时按住也不执行', () => {
    vi.useFakeTimers()
    const off = vi.fn()
    const busy = vi.fn()
    render(
      h(
        'div',
        null,
        h(Button, { variant: 'danger', disabled: true, onClick: off }, '退役'),
        h(Button, { variant: 'danger', loading: true, onClick: busy }, '退役'),
      ),
    )
    const [a, b] = [...container.querySelectorAll<HTMLButtonElement>('.zj-obj-btn')]
    pointer(a as HTMLButtonElement, 'pointerdown')
    pointer(b as HTMLButtonElement, 'pointerdown')
    act(() => vi.advanceTimersByTime(2000))
    expect(off).not.toHaveBeenCalled()
    expect(busy).not.toHaveBeenCalled()
  })

  it('dangerGhost 同样要按住才执行', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    render(h(Button, { variant: 'dangerGhost', onClick }, '删除设备位'))
    const button = buttonOf()

    pointer(button, 'pointerdown')
    act(() => vi.advanceTimersByTime(1000))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('非 danger 按钮单击立即执行，onClick 拿到事件', () => {
    const seen: Array<{ type: string; currentTarget: EventTarget | null }> = []
    render(
      h(
        Button,
        {
          variant: 'primary',
          onClick: (event: { type: string; currentTarget: EventTarget | null }) => {
            seen.push({ type: event.type, currentTarget: event.currentTarget })
          },
        },
        '保存',
      ),
    )
    const button = buttonOf()
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.type).toBe('click')
    expect(seen[0]?.currentTarget).toBe(button)
  })

  it('调用方的 onPointerDown / onKeyDown 仍会被调用（Radix Slot 当 Menu trigger 时不被盖掉）', () => {
    vi.useFakeTimers()
    const onPointerDown = vi.fn()
    const onKeyDown = vi.fn()
    const onClick = vi.fn()
    render(
      h(
        'div',
        null,
        h(
          Button,
          { variant: 'secondary', onPointerDown, onKeyDown, onClick, 'aria-label': '更多指令' },
          '更多',
        ),
      ),
    )
    const button = buttonOf()
    pointer(button, 'pointerdown')
    expect(onPointerDown).toHaveBeenCalledTimes(1)
    key(button, 'keydown', 'Enter')
    expect(onKeyDown).toHaveBeenCalledTimes(1)
    // 非危险按钮：调用方的 onClick 照常执行
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('非 danger 按钮不渲染按住进度轨', () => {
    render(h(Button, { variant: 'primary' }, '保存'))
    expect(container.querySelector('.zj-obj-btn__hold')).toBeNull()
  })
})
