import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Select } from '../src/index.ts'
import { renderUi } from './render.tsx'

const options = [
  { value: 'changde', label: '常德高铁站' },
  { value: 'liuye', label: '柳叶湖景区' },
  { value: 'museum', label: '常德市博物馆', disabled: true },
]

describe('Select', () => {
  it('显示占位文字，打开后选择选项', async () => {
    const onValueChange = vi.fn()
    renderUi(<Select aria-label="项目" options={options} onValueChange={onValueChange} />)
    const trigger = screen.getByRole('combobox', { name: '项目' })
    expect(trigger).toHaveTextContent('请选择')
    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole('option', { name: '柳叶湖景区' }))
    expect(onValueChange).toHaveBeenCalledWith('liuye')
    expect(trigger).toHaveTextContent('柳叶湖景区')
  })

  it('禁用项不可选', async () => {
    renderUi(<Select aria-label="项目" options={options} />)
    await userEvent.click(screen.getByRole('combobox', { name: '项目' }))
    expect(await screen.findByRole('option', { name: '常德市博物馆' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })
})
