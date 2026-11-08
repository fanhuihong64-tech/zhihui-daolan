import type { Intent } from '@zhijing/contract'
import { describe, expect, it, vi } from 'vitest'
import { type ExecuteDeps, execute, UNAVAILABLE } from '../src/shell/palette/execute.ts'

function deps() {
  return {
    go: vi.fn<ExecuteDeps['go']>(),
    switchProject: vi.fn<ExecuteDeps['switchProject']>(),
    openNotifications: vi.fn<ExecuteDeps['openNotifications']>(),
    markAllRead: vi.fn<ExecuteDeps['markAllRead']>(),
    setTheme: vi.fn<ExecuteDeps['setTheme']>(),
    setMotion: vi.fn<ExecuteDeps['setMotion']>(),
    rebootDevice: vi.fn<ExecuteDeps['rebootDevice']>(),
  } satisfies ExecuteDeps
}

function intent(action: string, slots: Intent['slots'] = {}): Intent {
  const [object, verb] = action.split('.') as [Intent['object'], string]
  return {
    action,
    object,
    verb: (verb === 'create' ? 'create' : 'open') as Intent['verb'],
    slots,
    confidence: 0.9,
    explanation: '',
    sources: ['rules'],
  }
}

const project = { type: 'project' as const, id: 'p1', name: '韶山' }

describe('execute', () => {
  it('新建点位：带项目跳到空间页并打开新建', () => {
    const d = deps()
    execute(intent('poi.create', { project }), d)
    expect(d.go).toHaveBeenCalledWith('/space', { create: '1' }, 'p1')
  })

  it('设备列表带状态筛选', () => {
    const d = deps()
    execute(intent('device.list', { status: 'offline' }), d)
    expect(d.go).toHaveBeenCalledWith('/devices', { status: 'offline' }, undefined)
  })

  it('时间范围原样带到数据页', () => {
    const d = deps()
    const timeRange = { from: '2026-11-01T00:00:00Z', to: '2026-11-08T00:00:00Z', label: '上周' }
    execute(intent('insight.open', { timeRange }), d)
    expect(d.go).toHaveBeenCalledWith(
      '/insight',
      { from: timeRange.from, to: timeRange.to, range: '上周' },
      undefined,
    )
  })

  it('切项目只在有项目槽位时执行', () => {
    const d = deps()
    execute(intent('project.switch'), d)
    expect(d.switchProject).not.toHaveBeenCalled()
    execute(intent('project.switch', { project }), d)
    expect(d.switchProject).toHaveBeenCalledWith('p1')
  })

  it('未读通知打开抽屉的未读分组', () => {
    const d = deps()
    execute(intent('notification.open', { status: 'unread' }), d)
    expect(d.openNotifications).toHaveBeenCalledWith(true)
  })

  it('主题只接受合法取值', () => {
    const d = deps()
    execute(intent('theme.set', { value: 'purple' }), d)
    expect(d.setTheme).not.toHaveBeenCalled()
    execute(intent('theme.set', { value: 'dark' }), d)
    expect(d.setTheme).toHaveBeenCalledWith('dark')
  })

  it('未实现的动作不执行任何东西', () => {
    for (const action of Object.keys(UNAVAILABLE)) {
      const d = deps()
      execute(intent(action), d)
      for (const fn of Object.values(d)) expect(fn).not.toHaveBeenCalled()
    }
  })

  it('远程重启：下发给指定设备', () => {
    const d = deps()
    execute(
      intent('device.reboot', { project, device: { type: 'device', id: 'd1', name: '3 号机' } }),
      d,
    )
    expect(d.rebootDevice).toHaveBeenCalledWith('d1', '3 号机', 'p1')
  })

  it('新建设备位：打开预填数量的向导', () => {
    const d = deps()
    execute(intent('deviceSlot.create', { project, count: 5 }), d)
    expect(d.go).toHaveBeenCalledWith('/devices', { create: '1', count: '5' }, 'p1')
  })
})

describe('终端定制', () => {
  it('打开终端定制：带项目，点名设备时定位到单台', () => {
    const d = deps()
    execute(intent('terminal.open', { project }), d)
    expect(d.go).toHaveBeenCalledWith('/customize', {}, 'p1')
    const d2 = deps()
    execute(
      intent('terminal.open', { project, device: { type: 'device', id: 'd1', name: '一号机' } }),
      d2,
    )
    expect(d2.go).toHaveBeenCalledWith('/customize', { device: 'd1' }, 'p1')
  })
})
