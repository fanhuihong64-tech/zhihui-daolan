// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AccessView, Session } from '@zhijing/contract'
import { ToastProvider } from '@zhijing/ui'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { navigate, switchTenant, enterSystem } = vi.hoisted(() => ({
  navigate: vi.fn(),
  switchTenant: vi.fn(),
  enterSystem: vi.fn(),
}))
let current: Session

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))

vi.mock('../src/auth/session.tsx', () => ({
  useSession: () => current,
  useSwitchTenant: () => ({ mutateAsync: switchTenant, isPending: false }),
}))

vi.mock('../src/shell/project.ts', () => ({
  useCurrentProject: () => ({
    project: undefined,
    projects: [],
    isPending: false,
    error: null,
    refetch: () => {},
  }),
  useSwitchProject: () => vi.fn(),
}))

vi.mock('../src/api/auth-client.ts', () => ({
  authApi: { enterSystem, enterProject: vi.fn(), switchTenant },
  toFacingError: (error: unknown) => error,
}))

import { LayerSwitch, ReturnSystemRow } from '../src/shell/layer-switch.tsx'
import { UnitBar } from '../src/shell/unit-bar.tsx'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let client: QueryClient

beforeEach(() => {
  navigate.mockReset()
  switchTenant.mockReset()
  enterSystem.mockReset()
  switchTenant.mockImplementation(async () => current)
  enterSystem.mockImplementation(async () => current)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  client.clear()
})

function render(node: ReactNode) {
  act(() => root.render(h(QueryClientProvider, { client }, h(ToastProvider, null, node))))
}

const view = (overrides: Partial<AccessView> = {}): AccessView => ({
  level: 'project',
  canEnterSystem: true,
  activeProjectId: 'p1',
  projects: [{ id: 'p1', name: '甲项目', roleKey: 'tenant.admin' }],
  landing: { kind: 'system' },
  ...overrides,
})

const platform = {
  tenantId: 'tp',
  tenantName: '平台总控',
  role: { key: 'platform.superadmin', name: '平台超级管理员' },
}

function session(overrides: {
  tenant?: 'customer' | 'platform'
  access?: AccessView
  platformIdentity?: boolean
}): Session {
  const kind = overrides.tenant ?? 'customer'
  return {
    user: {
      id: 'u1',
      displayName: '平台超管',
      email: 'owner@test',
      phone: null,
      twoFactorEnabled: false,
    },
    tenant: {
      id: kind === 'platform' ? 'tp' : 'tb',
      name: kind === 'platform' ? '平台总控' : '韶山',
      kind,
    },
    tenants: [
      { id: 'tb', name: '韶山', kind: 'customer' },
      { id: 'tp', name: '平台总控', kind: 'platform' },
    ],
    platform: overrides.platformIdentity === false ? null : platform,
    onBehalf: false,
    role: { key: 'tenant.admin', name: '客户管理员' },
    permissions: ['identity.member.read'],
    features: ['core'],
    dataScope: { kind: 'all', projectIds: [], regions: [] },
    access: overrides.access ?? view(),
    preview: null,
    stepUpValidUntil: null,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  } as Session
}

describe('顶栏不再有「返回总控」', () => {
  it('平台成员在客户单位里：顶栏只有单位名，没有返回按钮', () => {
    current = session({ access: view({ level: 'project', activeProjectId: 'p1' }) })
    render(h(UnitBar, { compact: false }))
    expect(container.textContent).toContain('正在管理')
    expect(container.textContent).not.toContain('返回总控')
    expect(container.querySelector('[data-testid="zj-back-to-console"]')).toBeNull()
  })
})

describe('侧栏只有一个「返回系统」，按层级逐级向上', () => {
  it('单位项目层：只有一个返回系统，按了回本单位系统层', async () => {
    current = session({ access: view({ level: 'project', activeProjectId: 'p1' }) })
    render(h(LayerSwitch, {}))
    const buttons = container.querySelectorAll('[data-testid="zj-return-system"]')
    expect(buttons).toHaveLength(1)
    expect(container.textContent).not.toContain('返回总控')
    await act(async () => (buttons[0] as HTMLButtonElement).click())
    expect(enterSystem).toHaveBeenCalledTimes(1)
    expect(switchTenant).not.toHaveBeenCalled()
  })

  it('客户单位系统层 + 平台身份：同一个返回系统去平台总控', async () => {
    current = session({ access: view({ level: 'system', activeProjectId: null }) })
    render(h(LayerSwitch, {}))
    const button = container.querySelector('[data-testid="zj-return-system"]') as HTMLButtonElement
    expect(button.textContent).toContain('返回系统')
    expect(button.textContent).toContain('平台总控')
    await act(async () => button.click())
    expect(switchTenant).toHaveBeenCalledWith('tp')
    expect(enterSystem).not.toHaveBeenCalled()
  })

  it('平台总控自身：没有返回系统', () => {
    current = session({
      tenant: 'platform',
      access: view({ level: 'system', activeProjectId: null }),
    })
    render(h(LayerSwitch, {}))
    expect(container.querySelector('[data-testid="zj-return-system"]')).toBeNull()
  })

  it('项目管理员：没有返回系统', () => {
    current = session({
      platformIdentity: false,
      access: view({ canEnterSystem: false, level: 'project', activeProjectId: 'p1' }),
    })
    render(h(LayerSwitch, {}))
    expect(container.querySelector('[data-testid="zj-return-system"]')).toBeNull()
  })
})

describe('手机档切换器里的返回系统行', () => {
  it('有图标、有文字，与项目行同尺寸同对齐', () => {
    render(h(ReturnSystemRow, { step: 'system', onPress: () => {} }))
    const row = container.querySelector('[data-testid="zj-return-system"]') as HTMLElement
    expect(row).not.toBeNull()
    expect(row.querySelector('svg')).not.toBeNull()
    expect(row.className).toContain('zj-layer__row')
    expect(row.textContent).toContain('返回系统')
    expect(row.textContent).toContain('系统')
  })

  it('去平台总控时右侧写明去向，图标仍在', () => {
    render(h(ReturnSystemRow, { step: 'platform', onPress: () => {} }))
    const row = container.querySelector('[data-testid="zj-return-system"]') as HTMLElement
    expect(row.querySelector('svg')).not.toBeNull()
    expect(row.textContent).toContain('平台总控')
  })
})
