import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { Tabs } from '../src/index.ts'
import { renderUi } from './render.tsx'

const items = [
  { value: 'all', label: '全部', count: 128, content: <p>全部设备</p> },
  { value: 'online', label: '在线', count: 121, content: <p>在线设备</p> },
  { value: 'alert', label: '告警', count: 3, content: <p>告警设备</p> },
]

describe('Tabs', () => {
  it('选中指示只有一个，跟着选中项走', async () => {
    renderUi(<Tabs aria-label="设备筛选" items={items} />)
    expect(screen.getAllByTestId('tabs-indicator')).toHaveLength(1)
    expect(screen.getByRole('tab', { name: /全部/ })).toContainElement(
      screen.getByTestId('tabs-indicator'),
    )
    await userEvent.click(screen.getByRole('tab', { name: /告警/ }))
    expect(screen.getByRole('tab', { name: /告警/ })).toContainElement(
      screen.getByTestId('tabs-indicator'),
    )
    expect(screen.getByRole('tabpanel')).toHaveTextContent('告警设备')
  })

  it('← → 切换标签', async () => {
    renderUi(<Tabs aria-label="设备筛选" items={items} />)
    await userEvent.tab()
    expect(screen.getByRole('tab', { name: /全部/ })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: /在线/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tablist', { name: '设备筛选' })).toBeInTheDocument()
  })
})
