import type { UpdateContentParams } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  contentVersionLabel,
  currentContentHash,
  estimatedBytesFor,
  noticeKindOf,
} from '../src/modules/release/notice.js'

const hash = (c: string) => c.repeat(64)

function params(fullSize: number, deltaSize: number, base: string): UpdateContentParams {
  return {
    releaseId: 'r',
    rolloutId: 'o',
    releaseSeq: 3,
    contentHash: hash('a'),
    full: { url: 'https://example.com/full.zip', size: fullSize, sha256: hash('a') },
    deltas: [
      {
        url: 'https://example.com/d.zip',
        size: deltaSize,
        sha256: hash('b'),
        baseContentHash: base,
      },
    ],
    switchWhen: 'immediate',
    maxBytesPerSecond: null,
  }
}

describe('contentVersionLabel（内容版本 → 对外 ZJ 号）', () => {
  it('第 1 个内容版本显示 ZJ1.1，第 7 个显示 ZJ1.7', () => {
    expect(contentVersionLabel(1)).toBe('ZJ1.1')
    expect(contentVersionLabel(7)).toBe('ZJ1.7')
  })

  it('序号异常时退回 v<序号>，不抛错', () => {
    expect(contentVersionLabel(0)).toBe('ZJ1.0')
    expect(contentVersionLabel(Number.NaN)).toBe('vNaN')
  })
})

describe('noticeKindOf（这次更新是什么）', () => {
  it('终端定制发布按提示种类原样带出', () => {
    expect(noticeKindOf({ noticeKind: 'customize' })).toBe('customize')
    expect(noticeKindOf({ noticeKind: 'standby' })).toBe('standby')
  })

  it('普通内容发布、没有提示或提示不认识时按 content', () => {
    expect(noticeKindOf(null)).toBe('content')
    expect(noticeKindOf({})).toBe('content')
    expect(noticeKindOf({ noticeKind: 'settings' })).toBe('content')
  })
})

describe('currentContentHash（终端上报的内容版本）', () => {
  it('拆出「v3 <哈希>」里的哈希', () => {
    expect(currentContentHash(`v3 ${hash('c')}`)).toBe(hash('c'))
    expect(currentContentHash(`  v12 ${hash('d')}  `)).toBe(hash('d'))
  })

  it('只报序号的也认（v2 / 2），没哈希按整包算', () => {
    expect(currentContentHash('v3')).toBeNull()
    expect(currentContentHash('2')).toBeNull()
  })

  it('空值、老格式、短哈希认不出时按整包算', () => {
    expect(currentContentHash(null)).toBeNull()
    expect(currentContentHash('')).toBeNull()
    expect(currentContentHash('20260429110431')).toBeNull()
    expect(currentContentHash('v3 abc')).toBeNull()
  })
})

describe('estimatedBytesFor（这台设备要下多少）', () => {
  const p = params(10_000_000, 120_000, hash('e'))

  it('当前内容正好是差分基线 → 用差分大小', () => {
    expect(estimatedBytesFor(p, hash('e'))).toBe(120_000)
  })

  it('基线对不上或不知道哈希 → 整包大小', () => {
    expect(estimatedBytesFor(p, hash('f'))).toBe(10_000_000)
    expect(estimatedBytesFor(p, null)).toBe(10_000_000)
  })
})
