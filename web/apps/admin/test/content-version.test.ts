import { describe, expect, it } from 'vitest'
import { splitContentVersion } from '../src/pages/format.ts'

describe('splitContentVersion（终端心跳上报的内容版本）', () => {
  it('「v<序号> <哈希前缀>」拆成两段', () => {
    expect(splitContentVersion('v3 608a2806ea2e')).toEqual({ label: 'v3', hash: '608a2806ea2e' })
  })
  it('别的写法整串保留', () => {
    expect(splitContentVersion('20260429110431')).toEqual({ label: '20260429110431', hash: null })
  })
  it('没报为 null', () => {
    expect(splitContentVersion(null)).toBeNull()
    expect(splitContentVersion('')).toBeNull()
  })
})
