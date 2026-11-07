import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { Plus } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { Button, IconButton } from '../src/index.ts'
import { renderUi } from './render.tsx'

describe('Button', () => {
  it('五种外观都只用 token 类名，默认 type=button', () => {
    for (const variant of ['primary', 'accent', 'secondary', 'ghost', 'danger'] as const) {
      renderUi(<Button variant={variant}>{variant}</Button>)
      const btn = screen.getByRole('button', { name: variant })
      expect(btn).toHaveAttribute('type', 'button')
      expect(btn).toHaveAttribute('data-variant', variant)
      expect(btn.className).not.toMatch(/\[|#|rgb/)
      // outline-hidden 会把轮廓样式置为 none，焦点态必须显式 outline-solid，否则焦点环不出现
      expect(btn.className).toContain('focus-visible:outline-solid')
    }
  })

  it('尺寸 32 / 36 / 44 对应控件高度 token', () => {
    renderUi(
      <>
        <Button size="sm">小</Button>
        <Button size="md">中</Button>
        <Button size="lg">大</Button>
      </>,
    )
    expect(screen.getByRole('button', { name: '小' }).className).toContain('h-(--zj-control-sm)')
    expect(screen.getByRole('button', { name: '中' }).className).toContain('h-(--zj-control-md)')
    expect(screen.getByRole('button', { name: '大' }).className).toContain('h-(--zj-control-lg)')
  })

  it('键盘 Enter / Space 触发点击', async () => {
    const onClick = vi.fn()
    renderUi(<Button onClick={onClick}>保存</Button>)
    await userEvent.tab()
    expect(screen.getByRole('button', { name: '保存' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard(' ')
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('loading：禁用、aria-busy、显示转圈且保留文字宽度', async () => {
    const onClick = vi.fn()
    renderUi(
      <Button loading onClick={onClick}>
        发布
      </Button>,
    )
    const btn = screen.getByRole('button', { name: '发布' })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('button-spinner')).toBeInTheDocument()
    await userEvent.click(btn)
    expect(onClick).not.toHaveBeenCalled()
  })
})

describe('IconButton', () => {
  it('必须有 aria-label', () => {
    renderUi(
      <IconButton label="新建点位">
        <Plus aria-hidden />
      </IconButton>,
    )
    expect(screen.getByRole('button', { name: '新建点位' })).toBeInTheDocument()
  })
})
