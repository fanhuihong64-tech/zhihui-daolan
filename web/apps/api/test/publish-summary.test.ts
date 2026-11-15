import { describe, expect, it } from 'vitest'
import type { PublishAuditEvent } from '../src/modules/release/publish-summary.js'
import {
  groupAuditByModule,
  moduleOfAudit,
  summarizeModule,
} from '../src/modules/release/publish-summary.js'

const event = (
  overrides: Partial<PublishAuditEvent> & Pick<PublishAuditEvent, 'action'>,
): PublishAuditEvent => ({
  targetType: null,
  targetId: null,
  targetLabel: null,
  at: new Date('2026-11-12T01:00:00.000Z'),
  actor: '张三',
  after: null,
  ...overrides,
})

describe('审计记录归模块', () => {
  it('内容与点位：点位、介绍、讲解、点位媒体', () => {
    expect(moduleOfAudit(event({ action: 'poi.updated', targetType: 'poi' }))).toBe('content')
    expect(moduleOfAudit(event({ action: 'content.text_saved', targetType: 'poi' }))).toBe(
      'content',
    )
    expect(moduleOfAudit(event({ action: 'voice.audio_selected', targetType: 'poi_text' }))).toBe(
      'content',
    )
    expect(moduleOfAudit(event({ action: 'media.poi_updated', targetType: 'poi' }))).toBe('content')
    expect(moduleOfAudit(event({ action: 'poi.icon.uploaded', targetType: 'project' }))).toBe(
      'content',
    )
  })

  it('空间与路网：空间、底图、路网', () => {
    expect(moduleOfAudit(event({ action: 'space.updated', targetType: 'space' }))).toBe('space')
    expect(moduleOfAudit(event({ action: 'route.network_saved', targetType: 'space' }))).toBe(
      'space',
    )
    expect(moduleOfAudit(event({ action: 'space.basemap_uploaded', targetType: 'space' }))).toBe(
      'space',
    )
  })

  it('终端外观与待机屏保共用 release.customize.saved，靠草稿字段区分', () => {
    expect(
      moduleOfAudit(
        event({
          action: 'release.customize.saved',
          targetType: 'project',
          after: { templateId: null, draft: { 'theme.mode': 'dark' } },
        }),
      ),
    ).toBe('appearance')
    expect(
      moduleOfAudit(
        event({
          action: 'release.customize.saved',
          targetType: 'project',
          after: { templateId: null, draft: { 'standby.idleSeconds': 120 } },
        }),
      ),
    ).toBe('standby')
    expect(
      moduleOfAudit(
        event({
          action: 'release.customize.saved',
          targetType: 'project',
          after: { 'standby.idleSeconds': 120, 'theme.mode': 'dark' },
        }),
      ),
    ).toBe('appearance')
  })

  it('品牌、公告、常用语', () => {
    expect(
      moduleOfAudit(
        event({
          action: 'release.customize.saved',
          targetType: 'project',
          after: { brandColor: '#A33B2E', welcome: [] },
        }),
      ),
    ).toBe('brand')
    expect(
      moduleOfAudit(
        event({
          action: 'release.customize.saved',
          targetType: 'project',
          after: { variant: 'main' },
        }),
      ),
    ).toBe('brand')
    expect(moduleOfAudit(event({ action: 'release.notice.created', targetType: 'project' }))).toBe(
      'notice',
    )
    expect(moduleOfAudit(event({ action: 'phrasebook.phrase_saved', targetType: 'phrase' }))).toBe(
      'phrase',
    )
  })

  it('设置类与发布本身不进清单', () => {
    expect(moduleOfAudit(event({ action: 'device.command.created', targetType: 'device' }))).toBe(
      null,
    )
    expect(moduleOfAudit(event({ action: 'device.slot.updated', targetType: 'device_slot' }))).toBe(
      null,
    )
    expect(moduleOfAudit(event({ action: 'release.version.created', targetType: 'project' }))).toBe(
      null,
    )
    expect(
      moduleOfAudit(event({ action: 'release.customize.published', targetType: 'project' })),
    ).toBe(null)
  })
})

describe('人话摘要', () => {
  it('内容与点位：改了 2 个点位：毛泽东同志故居、滴水洞', () => {
    const summary = summarizeModule('content', [
      event({ action: 'poi.updated', targetType: 'poi', targetLabel: '毛泽东同志故居' }),
      event({
        action: 'poi.updated',
        targetType: 'poi',
        targetLabel: '滴水洞',
        at: new Date('2026-11-12T02:00:00.000Z'),
        actor: '李四',
      }),
    ])
    expect(summary.summary).toBe('改了 2 个点位：毛泽东同志故居、滴水洞')
    expect(summary.changedAt).toBe('2026-11-12T02:00:00.000Z')
    expect(summary.changedBy).toBe('李四')
  })

  it('文本改在同一点位上只算一个点位；标题带语种后缀也能去重', () => {
    const summary = summarizeModule('content', [
      event({ action: 'poi.updated', targetType: 'poi', targetLabel: '滴水洞' }),
      event({ action: 'content.text_saved', targetType: 'poi', targetLabel: '滴水洞 · en' }),
    ])
    expect(summary.summary).toBe('改了 1 个点位：滴水洞')
  })

  it('只有讲解改动时说讲解', () => {
    const summary = summarizeModule('content', [
      event({ action: 'voice.audio_selected', targetType: 'poi_text' }),
    ])
    expect(summary.summary).toBe('换了 1 条讲解')
  })

  it('空间、外观、待机、品牌、公告、常用语各有说法', () => {
    expect(
      summarizeModule('space', [
        event({ action: 'route.network_saved', targetType: 'space', targetLabel: '园区' }),
      ]).summary,
    ).toBe('改了 1 处空间与路网：园区')
    expect(
      summarizeModule('appearance', [
        event({ action: 'release.customize.saved' }),
        event({ action: 'release.customize.saved' }),
      ]).summary,
    ).toBe('改了 2 处终端外观')
    expect(summarizeModule('standby', [event({ action: 'release.customize.saved' })]).summary).toBe(
      '改了 1 处待机与屏保',
    )
    expect(summarizeModule('brand', [event({ action: 'release.customize.saved' })]).summary).toBe(
      '改了项目品牌',
    )
    expect(
      summarizeModule('notice', [
        event({ action: 'release.notice.created', targetLabel: '闭园通知' }),
      ]).summary,
    ).toBe('改了 1 条公告：闭园通知')
    expect(summarizeModule('phrase', [event({ action: 'phrasebook.phrase_saved' })]).summary).toBe(
      '改了 1 条常用语',
    )
  })

  it('按模块分组时保持时间从旧到新', () => {
    const grouped = groupAuditByModule([
      event({ action: 'poi.updated', targetType: 'poi', at: new Date('2026-11-12T01:00:00.000Z') }),
      event({ action: 'route.network_saved', targetType: 'space' }),
      event({ action: 'device.command.created', targetType: 'device' }),
      event({ action: 'poi.updated', targetType: 'poi', at: new Date('2026-11-12T03:00:00.000Z') }),
    ])
    expect([...grouped.keys()].sort()).toEqual(['content', 'space'])
    expect(grouped.get('content')?.map((e) => e.at.toISOString())).toEqual([
      '2026-11-12T01:00:00.000Z',
      '2026-11-12T03:00:00.000Z',
    ])
  })
})
