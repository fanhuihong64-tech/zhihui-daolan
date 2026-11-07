import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { type Command, CommandPalette, useCommandPaletteHotkey } from '../src/index.ts'
import { renderUi } from './render.tsx'

function Harness({ onRun }: { onRun: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  useCommandPaletteHotkey(() => setOpen((o) => !o))
  const commands: Command[] = [
    { id: 'p1', group: '项目', label: '示例交通枢纽', onSelect: () => onRun('p1') },
    {
      id: 'p2',
      group: '项目',
      label: '示例景区',
      keywords: ['sljq'],
      onSelect: () => onRun('p2'),
    },
    { id: 'a1', group: '操作', label: '新建导览点位', onSelect: () => onRun('a1') },
  ]
  return <CommandPalette commands={commands} open={open} onOpenChange={setOpen} />
}

describe('CommandPalette', () => {
  it('⌘K / Ctrl+K 打开，Esc 关闭', async () => {
    renderUi(<Harness onRun={() => {}} />)
    await userEvent.keyboard('{Control>}k{/Control}')
    const input = await screen.findByRole('combobox', { name: '搜索命令' })
    expect(input).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await userEvent.keyboard('{Meta>}k{/Meta}')
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('按分组列出，输入过滤，↓ Enter 执行并关闭', async () => {
    const onRun = vi.fn()
    renderUi(<Harness onRun={onRun} />)
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(screen.getByRole('group', { name: '项目' })).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(3)
    await userEvent.keyboard('sljq')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    await userEvent.clear(screen.getByRole('combobox'))
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onRun).toHaveBeenCalledWith('p2')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('没有结果时提示', async () => {
    renderUi(<Harness onRun={() => {}} />)
    await userEvent.keyboard('{Control>}k{/Control}')
    await userEvent.keyboard('机场')
    expect(screen.getByText('没有找到"机场"')).toBeInTheDocument()
  })
})
