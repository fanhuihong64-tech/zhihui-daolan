import { describe, expect, it } from 'vitest'
import { shortAppVersion, splitContentVersion } from '../src/pages/format.ts'

describe('splitContentVersion（终端心跳上报的内容版本）', () => {
  it('「v<序号> <哈希前缀>」拆成两段', () => {
    expect(splitContentVersion('v3 608a2806ea2e')).toEqual({ label: 'v3', hash: '608a2806ea2e' })
  })
  it('只报序号、加号 / 减号连接也拆出序号', () => {
    expect(splitContentVersion('v3')).toEqual({ label: 'v3', hash: null })
    expect(splitContentVersion('3')).toEqual({ label: 'v3', hash: null })
    expect(splitContentVersion('v3+608a2806ea2e')).toEqual({
      label: 'v3',
      hash: '608a2806ea2e',
    })
    expect(splitContentVersion('v3-608a2806ea2e')).toEqual({
      label: 'v3',
      hash: '608a2806ea2e',
    })
  })
  it('别的写法整串保留', () => {
    expect(splitContentVersion('20260429110431')).toEqual({ label: '20260429110431', hash: null })
  })
  it('没报为 null', () => {
    expect(splitContentVersion(null)).toBeNull()
    expect(splitContentVersion('')).toBeNull()
  })
})

describe('shortAppVersion（设备列表窄列里的 App 版本）', () => {
  it('「versionName (versionCode)」只留 versionName', () => {
    expect(shortAppVersion('0.8.0 (80000187)')).toBe('0.8.0')
    expect(shortAppVersion('0.8.0-dev (80000187)')).toBe('0.8.0-dev')
  })
  it('别的写法原样保留，没报为 null', () => {
    expect(shortAppVersion('0.7.2')).toBe('0.7.2')
    expect(shortAppVersion(null)).toBeNull()
    expect(shortAppVersion('')).toBeNull()
  })
})
