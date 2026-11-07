import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { Search } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { Field, Input, Textarea } from '../src/index.ts'
import { renderUi } from './render.tsx'

describe('Field + Input / Textarea', () => {
  it('标签关联控件，说明文字进入 aria-describedby', () => {
    renderUi(
      <Field label="点位名称" hint="游客在屏幕上看到的名字">
        <Input placeholder="如 柳叶湖东门" />
      </Field>,
    )
    const input = screen.getByLabelText('点位名称')
    expect(input).toHaveAccessibleDescription('游客在屏幕上看到的名字')
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('错误：aria-invalid，错误文字以图标 + 文字显示', () => {
    renderUi(
      <Field label="设备编号" error="编号已被 B2-东出口 使用">
        <Input defaultValue="ZJ-0412" />
      </Field>,
    )
    const input = screen.getByLabelText('设备编号')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('编号已被 B2-东出口 使用')
  })

  it('带前置图标的输入框仍可输入', async () => {
    renderUi(<Input aria-label="搜索" leading={<Search aria-hidden />} />)
    const input = screen.getByRole('textbox', { name: '搜索' })
    await userEvent.type(input, '常德')
    expect(input).toHaveValue('常德')
  })

  it('Textarea 默认 3 行', () => {
    renderUi(<Textarea aria-label="讲解词" />)
    expect(screen.getByRole('textbox', { name: '讲解词' })).toHaveAttribute('rows', '3')
  })
})
