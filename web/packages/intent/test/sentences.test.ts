import { describe, expect, it } from 'vitest'
import { createIntentEngine, type Intent, type IntentContext } from '../src/index.js'
import { ctx } from './fixtures.js'

const engine = createIntentEngine()

interface Case {
  q: string
  action: string
  slots?: Partial<Record<'project' | 'space' | 'poi' | 'device' | 'member' | 'role', string>>
  status?: string
  value?: string
  /** 时间标签前缀，如「上周」 */
  time?: string
  ctx?: Partial<IntentContext>
  /** 必须能直接执行（不澄清） */
  sure?: boolean
}

const selectionDevice = {
  selection: { type: 'device' as const, id: 'd-hall', name: '大厅一体机' },
  currentModule: 'device' as const,
}
const selectionPoi = { selection: { type: 'poi' as const, id: 'poi-south', name: '南门入口' } }

/** 典型句式：组合句、同义词、拼音、首字母、错别字、简称、指代、相对时间、设置 */
const CASES: Case[] = [
  // ── 组合句（用户给的四句）──
  {
    q: '去韶山把离线设备列出来',
    action: 'device.list',
    slots: { project: 'p-shaoshan' },
    status: 'offline',
    sure: true,
  },
  { q: '新建点位在韶山底图', action: 'poi.create', slots: { space: 's-shaoshan' }, sure: true },
  { q: '看上周发布记录', action: 'release.list', time: '上周', sure: true },
  {
    q: '把张三设为编辑',
    action: 'member.assignRole',
    slots: { member: 'm-zhang', role: 'tenant.editor' },
    sure: true,
  },
  // ── 组合句（更多说法）──
  {
    q: '帮我把示例景区里所有掉线的终端找出来',
    action: 'device.list',
    slots: { project: 'p-demo' },
    status: 'offline',
    sure: true,
  },
  { q: '在示例景区一层上加个点位', action: 'poi.create', slots: { space: 's-demo' }, sure: true },
  {
    q: '把李四改成只读',
    action: 'member.assignRole',
    slots: { member: 'm-li', role: 'tenant.viewer' },
    sure: true,
  },
  { q: '去示例景区看看点位', action: 'poi.list', slots: { project: 'p-demo' }, sure: true },
  { q: '列出故障设备', action: 'device.list', status: 'fault', sure: true },
  { q: '邀请一个编辑', action: 'member.invite', slots: { role: 'tenant.editor' }, sure: true },
  { q: '把李四停用', action: 'member.disable', slots: { member: 'm-li' }, sure: true },
  { q: '重新启动大厅一体机', action: 'device.reboot', slots: { device: 'd-hall' }, sure: true },
  { q: '删除游客中心', action: 'poi.delete', slots: { poi: 'poi-visitor' }, sure: true },
  { q: '发布示例景区', action: 'release.publish', slots: { project: 'p-demo' }, sure: true },
  { q: '把最新内容发布到所有设备', action: 'release.publish', sure: true },
  {
    q: '回滚韶山到上一版',
    action: 'release.rollback',
    slots: { project: 'p-shaoshan' },
    sure: true,
  },
  { q: '示例景区退回上一版', action: 'release.rollback', slots: { project: 'p-demo' }, sure: true },
  { q: '切换到示例景区', action: 'project.switch', slots: { project: 'p-demo' }, sure: true },
  // ── 同义词与简称 ──
  { q: '设备', action: 'device.list', sure: true },
  { q: '屏幕', action: 'device.list', sure: true },
  { q: '操作记录', action: 'audit.list', sure: true },
  { q: '角色', action: 'role.list', sure: true },
  { q: '单位信息', action: 'org.open', sure: true },
  { q: '首页', action: 'home.open', sure: true },
  { q: '素材', action: 'content.open', sure: true },
  { q: '打开南门', action: 'poi.open', slots: { poi: 'poi-south' }, sure: true },
  { q: '查一下张三', action: 'member.open', slots: { member: 'm-zhang' }, sure: true },
  { q: '找游客中心', action: 'poi.open', slots: { poi: 'poi-visitor' }, sure: true },
  // ── 拼音全拼与首字母 ──
  { q: 'shaoshan', action: 'project.switch', slots: { project: 'p-shaoshan' }, sure: true },
  { q: 'sljq', action: 'project.switch', slots: { project: 'p-demo' }, sure: true },
  { q: 'xinjiandianwei', action: 'poi.create', sure: true },
  { q: 'xjdw', action: 'poi.create', sure: true },
  { q: 'lxsb', action: 'device.list', status: 'offline', sure: true },
  { q: 'dmdlp', action: 'device.open', slots: { device: 'd-east' }, sure: true },
  { q: 'dongmen', action: 'device.open', slots: { device: 'd-east' }, sure: true },
  { q: 'zj0001', action: 'device.open', slots: { device: 'd-east' }, sure: true },
  // ── 错别字（同音字与一字之差）──
  { q: '心建点位', action: 'poi.create', sure: true },
  { q: '列出离先设备', action: 'device.list', status: 'offline', sure: true },
  { q: '审机日志', action: 'audit.list', sure: true },
  { q: '东门到览屏', action: 'device.open', slots: { device: 'd-east' }, sure: true },
  { q: '打开大厅一休机', action: 'device.open', slots: { device: 'd-hall' }, sure: true },
  { q: '游客中芯', action: 'poi.open', slots: { poi: 'poi-visitor' }, sure: true },
  // ── 指代：「它」「这个」= 当前选中 ──
  {
    q: '重启它',
    action: 'device.reboot',
    slots: { device: 'd-hall' },
    ctx: selectionDevice,
    sure: true,
  },
  {
    q: '把这个删了',
    action: 'poi.delete',
    slots: { poi: 'poi-south' },
    ctx: selectionPoi,
    sure: true,
  },
  {
    q: '重启',
    action: 'device.reboot',
    slots: { device: 'd-hall' },
    ctx: selectionDevice,
    sure: true,
  },
  // ── 相对时间 ──
  { q: '近7天审计日志', action: 'audit.list', time: '近 7 天', sure: true },
  { q: '最近三天的操作日志', action: 'audit.list', time: '近 3 天', sure: true },
  { q: '昨天审计', action: 'audit.list', time: '昨天', sure: true },
  { q: '上个月的数据', action: 'insight.open', time: '上个月', sure: true },
  { q: '本周发布', action: 'release.list', time: '本周', sure: true },
  { q: '今天的客流', action: 'insight.open', time: '今天', sure: true },
  // ── 设置与通知 ──
  { q: '深色模式', action: 'theme.set', value: 'dark', sure: true },
  { q: '显示暗色', action: 'theme.set', value: 'dark', sure: true },
  { q: '切换到浅色', action: 'theme.set', value: 'light', sure: true },
  { q: '减弱动效', action: 'motion.set', value: 'reduce', sure: true },
  { q: '未读通知', action: 'notification.open', status: 'unread', sure: true },
  { q: '全部已读', action: 'notification.markRead', sure: true },
]

function check(c: Case, intent: Intent | undefined) {
  expect(intent, `「${c.q}」没有结果`).toBeDefined()
  const i = intent as Intent
  expect(i.action).toBe(c.action)
  for (const [slot, id] of Object.entries(c.slots ?? {}))
    expect(
      (i.slots as Record<string, { id: string } | undefined>)[slot]?.id,
      `${c.q} → ${slot}`,
    ).toBe(id)
  if (c.status) expect(i.slots.status).toBe(c.status)
  if (c.value) expect(i.slots.value).toBe(c.value)
  if (c.time) expect(i.slots.timeRange?.label.startsWith(c.time)).toBe(true)
  expect(i.explanation.length).toBeGreaterThan(0)
}

describe(`典型句式（${CASES.length} 条）`, () => {
  it('不少于 40 条', () => expect(CASES.length).toBeGreaterThanOrEqual(40))

  it.each(CASES)('$q → $action', (c) => {
    const result = engine.parseSync(c.q, ctx(c.ctx))
    if (c.sure) {
      expect(
        result.clarify,
        `「${c.q}」不该澄清：${JSON.stringify(result.intents.slice(0, 2).map((i) => [i.action, i.confidence]))}`,
      ).toBe(false)
      check(c, result.top)
    } else check(c, result.intents[0])
  })
})

describe('「理解为」', () => {
  it('组合句写出项目、状态', () => {
    const r = engine.parseSync('去韶山把离线设备列出来', ctx())
    expect(r.top?.explanation).toBe('在「韶山市旅游区」列出离线设备')
  })
  it('时间写成具体日期（周一为一周第一天）', () => {
    const r = engine.parseSync('看上周发布记录', ctx())
    expect(r.top?.explanation).toContain('上周（10月26日–11月1日）')
    expect(r.top?.slots.timeRange).toMatchObject({
      from: '2026-10-25T16:00:00.000Z',
      to: '2026-11-01T16:00:00.000Z',
    })
  })
  it('改角色', () => {
    expect(engine.parseSync('把张三设为编辑', ctx()).top?.explanation).toBe(
      '把成员「张三」的角色设为「内容编辑」',
    )
  })
})
