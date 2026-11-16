// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '@zhijing/ui'
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 类型管理改名回归：服务端整包替换 name，改名必须带上已有的其他语种，
 * 否则在内容页填好的英文名会被抹掉。
 */
const mocks = vi.hoisted(() => {
  const type = {
    id: 'type-1',
    tenantId: 't',
    projectId: 'project-1',
    name: { zh: '卫生间', en: 'Toilet HV' },
    icon: null,
    iconKey: 'ic_poi_toilet',
    sort: 10,
    poiCount: 2,
    version: 7,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdBy: null,
    updatedBy: null,
  }
  return { type, updateType: vi.fn(async () => ({})) }
})

vi.mock('../src/api/client.ts', () => ({
  api: { poi: { updateType: mocks.updateType } },
  assetUrl: (id: string) => id,
}))

vi.mock('../src/api/queries.ts', () => ({
  keys: {
    poiTypes: (projectId: string) => ['poi', 'types', projectId],
    pois: (projectId: string) => ['poi', 'list', projectId],
  },
  usePoiTypes: () => ({ data: [mocks.type] }),
  usePois: () => ({ data: [] }),
}))

import { TypesManager } from '../src/pages/space-editor/types-manager.tsx'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

function setValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(() => {
  // jsdom 没有 matchMedia；@zhijing/ui 的动效/断点读取它
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  })
  mocks.updateType.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('类型管理改名', () => {
  it('改中文名时发出的 name 保留已有英文名', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    act(() =>
      root.render(
        h(
          QueryClientProvider,
          { client: qc },
          h(
            ToastProvider,
            null,
            h(TypesManager, { projectId: 'project-1', open: true, onOpenChange: () => {} }),
          ),
        ),
      ),
    )
    const input = document.querySelector<HTMLInputElement>('input[aria-label="类型名称"]')
    expect(input).not.toBeNull()
    act(() => setValue(input as HTMLInputElement, '卫生间新名'))
    await act(async () => {
      ;(input as HTMLInputElement).dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(mocks.updateType).toHaveBeenCalledTimes(1)
    expect(mocks.updateType).toHaveBeenCalledWith({
      id: 'type-1',
      expectedVersion: 7,
      name: { zh: '卫生间新名', en: 'Toilet HV' },
    })
  })
})
