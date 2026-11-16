import { describe, expect, it } from 'vitest'
import { terminalAction, terminalPanel } from '../src/pages/overview/terminal-panel.ts'

describe('概览「终端」块', () => {
  it('没有设备位也没有终端：建设备位', () => {
    expect(terminalPanel(0, 0)).toEqual({ kind: 'create' })
  })

  it('设备位已有 1 个、还没有终端：给「去装机」，不再劝人建设备位', () => {
    expect(terminalPanel(0, 1)).toEqual({ kind: 'install', slots: 1 })
    expect(terminalPanel(0, 3)).toEqual({ kind: 'install', slots: 3 })
  })

  it('已有终端：显示设备列表', () => {
    expect(terminalPanel(1, 1)).toEqual({ kind: 'devices' })
    expect(terminalPanel(2, 0)).toEqual({ kind: 'devices' })
  })

  it('终端块按钮一律次按钮：主按钮只留给「下一步」卡', () => {
    expect(terminalAction({ kind: 'install', slots: 1 })).toEqual({
      label: '去装机',
      variant: 'secondary',
      create: false,
    })
    expect(terminalAction({ kind: 'create' })).toEqual({
      label: '建设备位',
      variant: 'secondary',
      create: true,
    })
  })
})
