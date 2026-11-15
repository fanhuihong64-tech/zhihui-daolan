import { fireEvent, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import {
  ColorPicker,
  contrastOf,
  darkenTo,
  hexToHsv,
  hsvToRgb,
  normalizeHex,
  rgbToHex,
  WHITE,
} from '../src/index.ts'
import { renderUi } from './render.tsx'

describe('取色换算', () => {
  it('HEX ↔ HSV 往返不丢色，接受 #RGB 与无井号写法', () => {
    for (const hex of ['#2F5B88', '#8A5A2E', '#55554F', '#000000', '#FFFFFF', '#C8102E']) {
      expect(rgbToHex(...hsvToRgb(...hexToHsv(hex)))).toBe(hex)
    }
    expect(normalizeHex('2f5b88')).toBe('#2F5B88')
    expect(normalizeHex('#abc')).toBe('#AABBCC')
    expect(normalizeHex('#12345')).toBeNull()
  })

  it('对比度与 WCAG 一致；加深到达标', () => {
    expect(contrastOf('#000000', WHITE)).toBe(21)
    const fixed = darkenTo('#E8A33D', WHITE, 4.5)
    expect(contrastOf(fixed, WHITE)).toBeGreaterThanOrEqual(4.5)
    expect(hexToHsv(fixed)[0]).toBeCloseTo(hexToHsv('#E8A33D')[0], 0)
  })
})

function Harness({ initial = null }: { initial?: string | null }) {
  const [v, setV] = useState<string | null>(initial)
  return (
    <>
      <ColorPicker
        label="品牌色"
        value={v}
        onChange={setV}
        allowNone={{ label: '朱砂（默认）', swatchClassName: 'bg-accent-fill' }}
        suggestions={[{ value: '#8A5A2E', name: '赭石' }]}
        contrast={{ against: WHITE, min: 4.5, label: '白字' }}
      />
      <output data-testid="value">{v ?? 'none'}</output>
    </>
  )
}

describe('ColorPicker', () => {
  it('输入 HEX、看到对比度不够的提示与替代色，选用后提交', async () => {
    const user = userEvent.setup()
    renderUi(<Harness />)
    await user.click(screen.getByRole('button', { name: /品牌色：朱砂/ }))
    const hex = screen.getByTestId('color-hex')
    fireEvent.change(hex, { target: { value: '#E8A33D' } })
    expect(screen.getByTestId('color-contrast')).toHaveTextContent('不到 4.5:1')
    await user.click(screen.getByRole('button', { name: /^改用 #/ }))
    expect(screen.getByTestId('color-contrast')).toHaveTextContent('达标')
    await user.click(screen.getByTestId('color-apply'))
    expect(
      contrastOf(screen.getByTestId('value').textContent as string, WHITE),
    ).toBeGreaterThanOrEqual(4.5)
  })

  it('取自 Logo 的推荐色一点即选；方向键微调色相；可回到默认', async () => {
    const user = userEvent.setup()
    renderUi(<Harness initial="#2F5B88" />)
    await user.click(screen.getByRole('button', { name: /品牌色：#2F5B88/ }))
    await user.click(screen.getByRole('button', { name: '赭石 #8A5A2E' }))
    expect(screen.getByTestId('color-hex')).toHaveValue('#8A5A2E')
    const hue = screen.getByRole('slider', { name: '色相' })
    const before = Number(hue.getAttribute('aria-valuenow'))
    fireEvent.keyDown(hue, { key: 'ArrowRight', shiftKey: true })
    expect(Number(hue.getAttribute('aria-valuenow'))).toBeGreaterThan(before)
    await user.click(screen.getByRole('button', { name: '用朱砂（默认）' }))
    expect(screen.getByTestId('value')).toHaveTextContent('none')
  })
})
