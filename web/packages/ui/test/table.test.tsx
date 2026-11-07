import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { type Column, DataTable } from '../src/index.ts'
import { renderUi } from './render.tsx'

interface Device {
  id: string
  name: string
  code: string
}

const rows: Device[] = Array.from({ length: 500 }, (_, i) => ({
  id: `d${i}`,
  name: `B2-东出口 ${i + 1} 号屏`,
  code: `ZJ-${String(i + 1).padStart(4, '0')}`,
}))

const columns: Column<Device>[] = [
  { key: 'name', header: '设备位', cell: (r) => r.name, grow: 2, mobile: 'title' },
  { key: 'code', header: '设备码', cell: (r) => r.code, mono: true },
]

const getRowId = (r: Device) => r.id

describe('DataTable', () => {
  it('500 行只渲染可见的一小部分（虚拟滚动）', () => {
    renderUi(<DataTable aria-label="设备" rows={rows} columns={columns} getRowId={getRowId} />)
    const grid = screen.getByRole('grid', { name: '设备' })
    expect(grid).toHaveAttribute('aria-rowcount', '501')
    const rendered = within(grid).getAllByRole('row').length - 1
    expect(rendered).toBeGreaterThan(0)
    expect(rendered).toBeLessThan(40)
  })

  it('↓ ↑ End 移动当前行，Enter 打开', async () => {
    const onRowOpen = vi.fn()
    renderUi(
      <DataTable
        aria-label="设备"
        rows={rows.slice(0, 20)}
        columns={columns}
        getRowId={getRowId}
        onRowOpen={onRowOpen}
      />,
    )
    const grid = screen.getByRole('grid')
    await userEvent.tab()
    expect(grid).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}')
    const activeId = grid.getAttribute('aria-activedescendant') as string
    expect(document.getElementById(activeId)).toHaveTextContent('B2-东出口 2 号屏')
    await userEvent.keyboard('{Enter}')
    expect(onRowOpen).toHaveBeenCalledWith(rows[1])
  })

  it('多选：Space 选中、Shift+↓ 扩选、Ctrl+A 全选、Esc 清空', async () => {
    const onSelectedChange = vi.fn()
    renderUi(
      <DataTable
        aria-label="设备"
        rows={rows.slice(0, 10)}
        columns={columns}
        getRowId={getRowId}
        selectable
        onSelectedChange={onSelectedChange}
      />,
    )
    const grid = screen.getByRole('grid')
    expect(grid).toHaveAttribute('aria-multiselectable', 'true')
    grid.focus()
    await userEvent.keyboard(' ')
    expect(onSelectedChange).toHaveBeenLastCalledWith(new Set(['d0']))
    await userEvent.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}')
    expect(onSelectedChange).toHaveBeenLastCalledWith(new Set(['d0', 'd1', 'd2']))
    await userEvent.keyboard('{Control>}a{/Control}')
    expect(onSelectedChange.mock.lastCall?.[0].size).toBe(10)
    expect(screen.getByRole('checkbox', { name: '全选' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.keyboard('{Escape}')
    expect(onSelectedChange).toHaveBeenLastCalledWith(new Set())
  })

  it('手机宽度变卡片列表，列名对读屏仍可见', () => {
    renderUi(
      <DataTable
        aria-label="设备"
        rows={rows.slice(0, 5)}
        columns={columns}
        getRowId={getRowId}
        layout="cards"
      />,
    )
    const grid = screen.getByRole('grid')
    expect(grid).toHaveAttribute('data-layout', 'cards')
    expect(screen.queryByRole('columnheader')).not.toBeInTheDocument()
    expect(screen.getAllByText('设备码：').length).toBeGreaterThan(0)
  })

  it('没有数据时显示空状态', () => {
    renderUi(
      <DataTable
        aria-label="设备"
        rows={[]}
        columns={columns}
        getRowId={getRowId}
        empty={<p>还没有设备</p>}
      />,
    )
    expect(screen.getByText('还没有设备')).toBeInTheDocument()
  })
})
