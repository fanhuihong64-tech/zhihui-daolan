import { describe, expect, it } from 'vitest'
import { checkSource } from '../src/rules.ts'

const rulesOf = (src: string) => checkSource('x.tsx', src).map((v) => v.rule)

describe('样式守门', () => {
  it('允许 token 类名、变量写法与方括号变体', () => {
    expect(
      rulesOf(
        `<div className="bg-surface-card p-4 h-(--zj-control-md) w-(--zj-layout-sheet) data-[state=open]:bg-surface-raised [&_svg]:shrink-0 aria-[selected=true]:text-text-primary has-[input[aria-invalid=true]]:border-status-danger" />`,
      ),
    ).toEqual([])
    expect(rulesOf(`<a href="#main">跳到内容</a>`)).toEqual([])
    expect(rulesOf(`const s = { color: 'var(--zj-text-primary)' }`)).toEqual([])
  })

  it('任意值', () => {
    expect(rulesOf(`<div className="mt-[13px]" />`)).toEqual(['arbitrary-value'])
    expect(rulesOf(`<div className="w-[240px] text-[#333]" />`)).toContain('arbitrary-value')
    expect(rulesOf(`<div className="[mask-type:luminance]" />`)).toEqual(['arbitrary-value'])
    expect(rulesOf(`<div className="bg-[url(a[1].png)]" />`)).toEqual(['arbitrary-value'])
  })

  it('裸色值与默认调色板', () => {
    expect(rulesOf(`.a { color: #fff; }`)).toEqual(['raw-color'])
    expect(rulesOf(`.a { background: rgb(0 0 0 / 0.5); }`)).toEqual(['raw-color'])
    expect(rulesOf(`style={{ color: '#B4412A' }}`)).toEqual(['raw-color'])
    expect(rulesOf(`<div className="bg-blue-500 text-white" />`)).toEqual([
      'default-palette',
      'default-palette',
    ])
  })

  it('unslop 列出的廉价写法', () => {
    expect(rulesOf(`<b className="font-bold uppercase tracking-wider" />`)).toEqual([
      'heavy-weight',
      'shouty-label',
      'shouty-label',
    ])
    expect(rulesOf(`<i className="transition-all hover:scale-105 animate-pulse" />`)).toEqual([
      'transition-all',
      'hover-scale',
      'looping-motion',
    ])
    expect(rulesOf(`<i className="bg-linear-to-r" />`)).toEqual(['gradient'])
    expect(rulesOf(`<span>新功能 ✨</span>`)).toEqual(['emoji'])
  })

  it('行尾注释可豁免', () => {
    expect(rulesOf(`.a { color: #fff; } /* check-styles-ignore: 第三方要求 */`)).toEqual([])
  })
})
