import { Cpu, LifeBuoy, MonitorSmartphone, Plus, QrCode, Settings } from 'lucide-react'
import { definePageActions, withScope } from '../registry.ts'

/** 设备与现场求助 */
export const deviceActions = withScope(
  [
    ...definePageActions('/devices', [
      {
        id: 'device.list',
        title: '设备',
        group: '前往',
        icon: Cpu,
        keywords: ['设备', '终端', '大屏', '屏幕', '在线状态', '离线'],
        pinned: true,
        nav: true,
        permissions: ['device.unit.read'],
        run: ({ go, projectId }) => go('/devices', {}, projectId),
      },
      {
        id: 'device.slot.create',
        title: '新建设备位',
        group: '新建',
        icon: Plus,
        keywords: ['设备位', '新增设备', '安装点', '激活码'],
        pinned: true,
        permissions: ['device.slot.manage'],
        run: ({ go, projectId }) => go('/devices', { create: 1 }, projectId),
      },
      {
        id: 'device.claim',
        title: '认领设备',
        group: '操作',
        icon: QrCode,
        keywords: ['激活', '设备码', '扫码', '绑定'],
        permissions: ['device.unit.activate'],
        run: ({ go, projectId }) => go('/devices/claim', {}, projectId),
      },
      {
        id: 'device.preview',
        title: '终端预览',
        group: '操作',
        icon: MonitorSmartphone,
        keywords: ['预览', '屏幕', '大屏效果', '终端样子'],
        permissions: ['device.unit.read'],
        run: ({ go, projectId }) => go('/devices/preview', {}, projectId),
      },
    ]),
    ...definePageActions('/assist', [
      {
        id: 'assist.list',
        title: '求助记录',
        group: '前往',
        icon: LifeBuoy,
        keywords: ['求助', '现场', '呼叫', '救援'],
        pinned: true,
        nav: true,
        permissions: ['assist.request.handle'],
        run: ({ go, projectId }) => go('/assist', {}, projectId),
      },
      {
        id: 'assist.settings',
        title: '求助设置',
        group: '设置',
        icon: Settings,
        keywords: ['求助', '救援电话', '通知接收人'],
        permissions: ['assist.settings.manage'],
        run: ({ go, projectId }) => go('/assist', { tab: 'settings' }, projectId),
      },
    ]),
  ],
  'project',
)
