import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Button, Dialog, DialogClose, Sheet, shouldDismissSheet } from '../src/index.ts'
import { renderUi } from './render.tsx'

function DialogHarness() {
  const [open, setOpen] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={<Button>删除点位</Button>}
      title="删除 B2-东出口？"
      description="终端会在下次同步时移除这个点位"
      footer={
        <>
          <DialogClose asChild>
            <Button>取消</Button>
          </DialogClose>
          <Button variant="danger">删除</Button>
        </>
      }
    />
  )
}

describe('Dialog', () => {
  it('打开后有标题与说明，焦点在框内，Esc 关闭并还焦点', async () => {
    renderUi(<DialogHarness />)
    const trigger = screen.getByRole('button', { name: '删除点位' })
    await userEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: '删除 B2-东出口？' })
    expect(dialog).toHaveAccessibleDescription('终端会在下次同步时移除这个点位')
    expect(dialog).toContainElement(document.activeElement as HTMLElement)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  it('Tab 在框内循环', async () => {
    renderUi(<DialogHarness />)
    await userEvent.click(screen.getByRole('button', { name: '删除点位' }))
    const dialog = await screen.findByRole('dialog')
    for (let i = 0; i < 5; i++) {
      await userEvent.tab()
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
    }
  })
})

function SheetHarness() {
  const [open, setOpen] = useState(true)
  return (
    <Sheet open={open} onOpenChange={setOpen} title="点位属性">
      <p>示例东门</p>
    </Sheet>
  )
}

function ControlledDialog() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>打开</Button>
      <Dialog open={open} onOpenChange={setOpen} title="发布到 48 台终端？" />
    </>
  )
}

describe('Dialog 受控打开（没有 trigger）', () => {
  it('关闭后焦点回到打开它的按钮', async () => {
    renderUi(<ControlledDialog />)
    const opener = screen.getByRole('button', { name: '打开' })
    await userEvent.click(opener)
    await screen.findByRole('dialog')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
  })
})

describe('Sheet', () => {
  it('PC/平板宽度从右侧进入', async () => {
    renderUi(<SheetHarness />)
    const sheet = await screen.findByRole('dialog', { name: '点位属性' })
    expect(sheet).toHaveAttribute('data-side', 'right')
    await userEvent.click(screen.getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('底部抽屉有拖拽把手', async () => {
    renderUi(
      <Sheet open onOpenChange={() => {}} side="bottom" title="点位属性">
        <p>示例东门</p>
      </Sheet>,
    )
    expect(await screen.findByRole('dialog')).toHaveAttribute('data-side', 'bottom')
    expect(screen.getByTestId('sheet-handle')).toBeInTheDocument()
  })

  it('下拉超过 120px 或速度超过 500px/s 才关闭', () => {
    expect(shouldDismissSheet({ offset: { x: 0, y: 60 }, velocity: { x: 0, y: 100 } })).toBe(false)
    expect(shouldDismissSheet({ offset: { x: 0, y: 140 }, velocity: { x: 0, y: 0 } })).toBe(true)
    expect(shouldDismissSheet({ offset: { x: 0, y: 30 }, velocity: { x: 0, y: 900 } })).toBe(true)
  })

  it('headerDivider 默认关闭，不影响既有 Sheet', async () => {
    renderUi(
      <Sheet open onOpenChange={() => {}} title="点位属性">
        <p>示例东门</p>
      </Sheet>,
    )
    const sheet = await screen.findByRole('dialog', { name: '点位属性' })
    const header = sheet.querySelector('[data-sheet-header]')
    expect(header).not.toHaveAttribute('data-divider')
    expect(header).not.toHaveClass('border-b')
  })

  it('headerDivider 打开时头部下方有分隔线，标题照常显示', async () => {
    renderUi(
      <Sheet open onOpenChange={() => {}} title="点位属性" headerDivider>
        <p>示例东门</p>
      </Sheet>,
    )
    const sheet = await screen.findByRole('dialog', { name: '点位属性' })
    const header = sheet.querySelector('[data-sheet-header]')
    expect(header).toHaveAttribute('data-divider', 'true')
    expect(header).toHaveClass('border-b')
    expect(sheet.querySelector('h2')).toHaveTextContent('点位属性')
  })
})
