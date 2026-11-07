import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Combobox, filterOptions } from '../src/index.ts'
import { renderUi } from './render.tsx'

const options = [
  { value: 'b2e', label: 'B2-东出口', keywords: ['ZJ-0412'] },
  { value: 'b2w', label: 'B2-西出口' },
  { value: 'gate', label: '柳叶湖东门' },
]

function Harness() {
  const [v, setV] = useState<string | null>(null)
  return (
    <>
      <Combobox aria-label="设备位" options={options} value={v} onValueChange={setV} />
      <output>{v ?? '无'}</output>
    </>
  )
}

describe('Combobox', () => {
  it('filterOptions 按标签与关键词匹配', () => {
    expect(filterOptions(options, '东').map((o) => o.value)).toEqual(['b2e', 'gate'])
    expect(filterOptions(options, 'zj-0412').map((o) => o.value)).toEqual(['b2e'])
    expect(filterOptions(options, ' ')).toHaveLength(3)
  })

  it('输入过滤，↓ 移动，Enter 选中', async () => {
    renderUi(<Harness />)
    const input = screen.getByRole('combobox', { name: '设备位' })
    await userEvent.click(input)
    expect(input).toHaveAttribute('aria-expanded', 'true')
    await userEvent.type(input, 'B2')
    expect(screen.getAllByRole('option')).toHaveLength(2)
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(screen.getByText('b2w')).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-expanded', 'false')
  })

  it('Esc 关闭并清空输入', async () => {
    renderUi(<Harness />)
    const input = screen.getByRole('combobox', { name: '设备位' })
    await userEvent.type(input, '柳')
    await userEvent.keyboard('{Escape}')
    expect(input).toHaveAttribute('aria-expanded', 'false')
    expect(input).toHaveValue('')
  })

  it('没有匹配时显示提示', async () => {
    renderUi(<Harness />)
    await userEvent.type(screen.getByRole('combobox', { name: '设备位' }), '机场')
    expect(screen.getByText('没有匹配项')).toBeInTheDocument()
  })
})
