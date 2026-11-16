// @vitest-environment jsdom
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/api/auth-client.ts', () => ({
  authApi: { stepUp: vi.fn() },
  toFacingError: () => ({ reason: '验证失败', action: '再试一次' }),
}))
vi.mock('../src/auth/session.tsx', () => ({
  sessionKey: ['session'],
  useSession: () => ({ user: { twoFactorEnabled: false } }),
}))

import { authApi } from '../src/api/auth-client.ts'
import { StepUpDialog } from '../src/auth/step-up.tsx'

const stepUp = vi.mocked(authApi.stepUp)

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  stepUp.mockReset()
  stepUp.mockResolvedValue({ validUntil: new Date().toISOString() })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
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
})

function render() {
  act(() => {
    root.render(
      h(StepUpDialog, {
        open: true,
        useCode: false,
        reason: '这项操作会让终端断开连接',
        onCancel: () => {},
        onVerified: () => {},
      }),
    )
  })
}

const formOf = () => {
  const form = document.querySelector('form')
  if (!(form instanceof HTMLFormElement)) throw new Error('没有找到表单')
  return form
}

const inputOf = () => {
  const input = document.querySelector('input[type="password"]')
  if (!(input instanceof HTMLInputElement)) throw new Error('没有找到密码框')
  return input
}

const submitOf = () => {
  const button = [...document.querySelectorAll('button')].find(
    (b) => b.textContent === '验证并继续',
  )
  if (!(button instanceof HTMLButtonElement)) throw new Error('没有找到「验证并继续」')
  return button
}

function submit() {
  act(() => {
    formOf().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
}

describe('身份复核：空值与自动重复按键', () => {
  it('密码为空时「验证并继续」不可用，表单提交也不发请求', () => {
    render()
    expect(submitOf().disabled).toBe(true)
    submit()
    expect(stepUp).not.toHaveBeenCalled()
  })

  it('自动重复的 Enter 被拦住，不提交空密码', () => {
    render()
    const input = inputOf()
    const repeated = new KeyboardEvent('keydown', {
      key: 'Enter',
      repeat: true,
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      input.dispatchEvent(repeated)
    })
    expect(repeated.defaultPrevented).toBe(true)
    expect(stepUp).not.toHaveBeenCalled()

    const first = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      input.dispatchEvent(first)
    })
    expect(first.defaultPrevented).toBe(false)
  })

  it('输入密码后正常 Enter 提交一次，传给接口的是密码', async () => {
    render()
    const input = inputOf()
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, 'correct horse battery')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      submit()
    })
    expect(stepUp).toHaveBeenCalledTimes(1)
    expect(stepUp).toHaveBeenCalledWith({ password: 'correct horse battery' })
  })
})
