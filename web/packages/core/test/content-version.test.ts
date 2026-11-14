import { describe, expect, it } from 'vitest'
import { contentVersionMatches, parseContentVersion } from '../src/content-version.js'

const hash = '608a2806ea2e'

describe('parseContentVersion（终端上报的内容版本）', () => {
  it('真机格式：v<序号> <哈希前 12 位>', () => {
    expect(parseContentVersion(`v2 ${hash}`)).toEqual({ seq: 2, hash, raw: `v2 ${hash}` })
    expect(parseContentVersion(`  v12 ${hash}  `)).toEqual({ seq: 12, hash, raw: `v12 ${hash}` })
  })

  it('只报序号：v2 与 2 都认', () => {
    expect(parseContentVersion('v2')).toEqual({ seq: 2, hash: null, raw: 'v2' })
    expect(parseContentVersion('2')).toEqual({ seq: 2, hash: null, raw: '2' })
    expect(parseContentVersion('v007')).toEqual({ seq: 7, hash: null, raw: 'v007' })
    expect(parseContentVersion('V2')).toEqual({ seq: 2, hash: null, raw: 'V2' })
  })

  it('加号、减号、空白连接哈希', () => {
    expect(parseContentVersion(`v2+${hash}`)).toEqual({ seq: 2, hash, raw: `v2+${hash}` })
    expect(parseContentVersion(`v2-${hash}`)).toEqual({ seq: 2, hash, raw: `v2-${hash}` })
    expect(parseContentVersion(`v2 ${hash.toUpperCase()}`)?.hash).toBe(hash)
    expect(parseContentVersion(`2+${hash}`)).toEqual({ seq: 2, hash, raw: `2+${hash}` })
  })

  it('空值、乱码、序号为 0、哈希过短或非十六进制返回 null', () => {
    expect(parseContentVersion(null)).toBeNull()
    expect(parseContentVersion(undefined)).toBeNull()
    expect(parseContentVersion('')).toBeNull()
    expect(parseContentVersion('   ')).toBeNull()
    expect(parseContentVersion('20260429110431')).toBeNull()
    expect(parseContentVersion('v0')).toBeNull()
    expect(parseContentVersion('v-2')).toBeNull()
    expect(parseContentVersion('v2 abc')).toBeNull()
    expect(parseContentVersion(`v2 ${hash} extra`)).toBeNull()
    expect(parseContentVersion(`v2 608a2806ea2g`)).toBeNull()
  })
})

describe('contentVersionMatches（终端当前内容是否就是期望版本）', () => {
  const desired = { releaseSeq: 2, contentHash: `608a2806ea2e${'0'.repeat(52)}` }

  it('序号一致且哈希前缀一致为 true', () => {
    expect(contentVersionMatches(parseContentVersion(`v2 ${hash}`), desired)).toBe(true)
    expect(contentVersionMatches(parseContentVersion(`2+${hash}`), desired)).toBe(true)
  })

  it('只报序号时按序号判断', () => {
    expect(contentVersionMatches(parseContentVersion('v2'), desired)).toBe(true)
    expect(contentVersionMatches(parseContentVersion('v1'), desired)).toBe(false)
  })

  it('序号不同或哈希对不上为 false', () => {
    expect(contentVersionMatches(parseContentVersion(`v3 ${hash}`), desired)).toBe(false)
    expect(contentVersionMatches(parseContentVersion('v2 ffffffffffff'), desired)).toBe(false)
  })

  it('没上报为 null（版本未知）；报了哈希但期望哈希缺失也为 null', () => {
    expect(contentVersionMatches(null, desired)).toBeNull()
    expect(
      contentVersionMatches(parseContentVersion(`v2 ${hash}`), {
        releaseSeq: 2,
        contentHash: null,
      }),
    ).toBeNull()
  })
})
