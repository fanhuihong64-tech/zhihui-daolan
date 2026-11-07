import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Checkbox, RadioGroup, Switch } from '../src/index.ts'
import { renderUi } from './render.tsx'

describe('Checkbox', () => {
  it('点击标签与 Space 都能切换', async () => {
    const onChange = vi.fn()
    renderUi(<Checkbox label="同时推送到全部终端" onCheckedChange={onChange} />)
    const box = screen.getByRole('checkbox', { name: '同时推送到全部终端' })
    await userEvent.click(screen.getByText('同时推送到全部终端'))
    expect(box).toHaveAttribute('aria-checked', 'true')
    box.focus()
    await userEvent.keyboard(' ')
    expect(box).toHaveAttribute('aria-checked', 'false')
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('半选状态 aria-checked=mixed', () => {
    renderUi(<Checkbox aria-label="全选" checked="indeterminate" />)
    expect(screen.getByRole('checkbox', { name: '全选' })).toHaveAttribute('aria-checked', 'mixed')
  })
})

describe('Switch', () => {
  it('role=switch，Space 切换', async () => {
    renderUi(<Switch label="夜间自动降低亮度" />)
    const sw = screen.getByRole('switch', { name: '夜间自动降低亮度' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    sw.focus()
    await userEvent.keyboard(' ')
    expect(sw).toHaveAttribute('aria-checked', 'true')
  })
})

describe('RadioGroup', () => {
  it('方向键在选项间移动，Space 选中', async () => {
    renderUi(
      <RadioGroup
        aria-label="播放模式"
        defaultValue="loop"
        options={[
          { value: 'loop', label: '循环播放' },
          { value: 'once', label: '播放一次' },
          { value: 'manual', label: '手动触发', disabled: true },
        ]}
      />,
    )
    const loop = screen.getByRole('radio', { name: '循环播放' })
    expect(loop).toBeChecked()
    loop.focus()
    await userEvent.keyboard('{ArrowDown}')
    const once = screen.getByRole('radio', { name: '播放一次' })
    expect(once).toHaveFocus()
    await userEvent.keyboard(' ')
    expect(once).toBeChecked()
    expect(screen.getByRole('radio', { name: '手动触发' })).toBeDisabled()
  })
})
