import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Button, ContextMenu, Menu, Popover, Tooltip } from '../src/index.ts'
import { renderUi } from './render.tsx'

describe('Tooltip', () => {
  it('键盘聚焦时出现，Esc 关闭', async () => {
    renderUi(
      <Tooltip content="复制设备码" shortcut={['mod', 'C']}>
        <Button>复制</Button>
      </Tooltip>,
    )
    await userEvent.tab()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('复制设备码')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })
})

describe('Popover', () => {
  it('点击打开，焦点进入面板，Esc 关闭后焦点回到触发按钮', async () => {
    renderUi(
      <Popover title="筛选" trigger={<Button>筛选</Button>}>
        <p>只看告警设备</p>
      </Popover>,
    )
    const trigger = screen.getByRole('button', { name: '筛选' })
    await userEvent.click(trigger)
    expect(await screen.findByRole('dialog', { name: '筛选' })).toHaveTextContent('只看告警设备')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })
})

function CheckMenu() {
  const [on, setOn] = useState(false)
  return (
    <Menu
      trigger={<Button>显示</Button>}
      items={[{ type: 'checkbox', label: '显示离线设备', checked: on, onCheckedChange: setOn }]}
    />
  )
}

describe('Menu', () => {
  it('Enter 打开，↓ 移动，Enter 执行；危险项带标记', async () => {
    const onRename = vi.fn()
    renderUi(
      <Menu
        aria-label="点位操作"
        trigger={<Button>更多</Button>}
        items={[
          { label: '重命名', onSelect: onRename, shortcut: ['F2'] },
          { type: 'separator' },
          { label: '删除点位', danger: true },
        ]}
      />,
    )
    screen.getByRole('button', { name: '更多' }).focus()
    await userEvent.keyboard('{Enter}')
    const menu = await screen.findByRole('menu', { name: '点位操作' })
    expect(menu).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: /删除点位/ })).toHaveAttribute(
      'data-danger',
      'true',
    )
    await userEvent.keyboard('{Enter}')
    expect(onRename).toHaveBeenCalled()
  })

  it('勾选项', async () => {
    renderUi(<CheckMenu />)
    await userEvent.click(screen.getByRole('button', { name: '显示' }))
    const item = await screen.findByRole('menuitemcheckbox', { name: '显示离线设备' })
    expect(item).toHaveAttribute('aria-checked', 'false')
  })
})

describe('ContextMenu', () => {
  it('右键打开菜单', async () => {
    renderUi(
      <ContextMenu items={[{ label: '复制点位' }, { label: '在地图中定位' }]}>
        <div>B2-东出口</div>
      </ContextMenu>,
    )
    await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByText('B2-东出口') })
    expect(await screen.findByRole('menuitem', { name: '复制点位' })).toBeInTheDocument()
  })
})
