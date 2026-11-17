import { Building2, LayoutGrid, LayoutTemplate, MonitorSmartphone, Server } from 'lucide-react'
import { definePageActions, withScope } from '../registry.ts'

/** 平台总控：只在平台方会话里出现 */
export const platformActions = withScope(
  [
    ...definePageActions('/platform', [
      {
        id: 'platform.overview',
        title: '平台总览',
        group: '平台',
        icon: LayoutGrid,
        keywords: ['平台', '总览', '全部客户'],
        pinned: true,
        nav: true,
        platformOnly: true,
        permissions: ['platform.tenant.read'],
        run: ({ go }) => go('/platform'),
      },
    ]),
    ...definePageActions('/platform/customers', [
      {
        id: 'platform.customers',
        title: '客户与项目',
        group: '平台',
        icon: Building2,
        keywords: ['客户', '单位', '租户', '项目'],
        pinned: true,
        nav: true,
        platformOnly: true,
        permissions: ['platform.tenant.read'],
        run: ({ go }) => go('/platform/customers'),
      },
      {
        id: 'platform.customer.create',
        title: '开通客户',
        group: '新建',
        icon: Building2,
        keywords: ['开通', '新客户', '新增单位', '租户'],
        pinned: true,
        platformOnly: true,
        permissions: ['platform.tenant.manage'],
        run: ({ go }) => go('/platform/customers', { create: '1' }),
      },
    ]),
    ...definePageActions('/platform/devices', [
      {
        id: 'platform.devices',
        title: '设备总表',
        group: '平台',
        icon: MonitorSmartphone,
        keywords: ['设备', '全部设备', '设备总表'],
        nav: true,
        platformOnly: true,
        permissions: ['platform.tenant.read'],
        run: ({ go }) => go('/platform/devices'),
      },
    ]),
    ...definePageActions('/platform/device-types', [
      {
        id: 'platform.deviceTypes',
        title: '设备类型',
        group: '平台',
        icon: MonitorSmartphone,
        keywords: ['类型', '设备类型', '屏幕规格'],
        pinned: true,
        nav: true,
        platformOnly: true,
        permissions: ['platform.tenant.read'],
        run: ({ go }) => go('/platform/device-types'),
      },
    ]),
    ...definePageActions('/platform/templates', [
      {
        id: 'platform.templates',
        title: '模板库',
        group: '平台',
        icon: LayoutTemplate,
        keywords: ['模板', '终端模板'],
        nav: true,
        platformOnly: true,
        permissions: ['platform.tenant.read'],
        run: ({ go }) => go('/platform/templates'),
      },
    ]),
    ...definePageActions('/platform/system', [
      {
        id: 'platform.system',
        title: '系统状态',
        group: '平台',
        icon: Server,
        keywords: ['系统', '状态', '证书', '服务'],
        nav: true,
        platformOnly: true,
        permissions: ['platform.tenant.read'],
        run: ({ go }) => go('/platform/system'),
      },
    ]),
  ],
  'platform',
)
