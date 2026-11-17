import { Building2, Moon, ScrollText, ShieldCheck, Sun, UserPlus, Users, Waves } from 'lucide-react'
import { definePageActions, withScope } from '../registry.ts'

/** 设置与外观：设置页属于系统层，外观动作到哪层都能用 */
export const settingsActions = [
  ...withScope(
    [
      ...definePageActions('/settings/members', [
        {
          id: 'member.list',
          title: '成员',
          group: '设置',
          icon: Users,
          keywords: ['成员', '用户', '人员', '账号'],
          pinned: true,
          nav: true,
          permissions: ['identity.member.read'],
          run: ({ go }) => go('/settings/members'),
        },
        {
          id: 'member.invite',
          title: '邀请成员',
          group: '新建',
          icon: UserPlus,
          keywords: ['邀请', '加人', '新成员', '账号'],
          permissions: ['identity.member.invite'],
          run: ({ go }) => go('/settings/members', { invite: '1' }),
        },
      ]),
      ...definePageActions('/settings/roles', [
        {
          id: 'role.list',
          title: '角色与权限',
          group: '设置',
          icon: ShieldCheck,
          keywords: ['角色', '权限', '角色权限'],
          pinned: true,
          nav: true,
          permissions: ['identity.role.read'],
          run: ({ go }) => go('/settings/roles'),
        },
      ]),
      ...definePageActions('/settings/audit', [
        {
          id: 'audit.list',
          title: '审计日志',
          group: '设置',
          icon: ScrollText,
          keywords: ['审计', '日志', '操作记录'],
          nav: true,
          permissions: ['identity.audit.read'],
          run: ({ go }) => go('/settings/audit'),
        },
      ]),
      ...definePageActions('/settings/org', [
        {
          id: 'org.open',
          title: '单位信息',
          group: '设置',
          icon: Building2,
          keywords: ['单位', '组织', '客户信息'],
          nav: true,
          permissions: ['identity.organization.read'],
          run: ({ go }) => go('/settings/org'),
        },
      ]),
    ],
    'system',
  ),
  ...withScope(
    definePageActions('*', [
      {
        id: 'theme.dark',
        title: '切换到深色主题',
        group: '外观',
        icon: Moon,
        keywords: ['深色', '暗色', '夜间', '主题'],
        pinned: true,
        run: ({ setTheme }) => setTheme('dark'),
      },
      {
        id: 'theme.light',
        title: '切换到浅色主题',
        group: '外观',
        icon: Sun,
        keywords: ['浅色', '亮色', '日间', '主题'],
        run: ({ setTheme }) => setTheme('light'),
      },
      {
        id: 'motion.reduce',
        title: '减弱动效',
        group: '外观',
        icon: Waves,
        keywords: ['动效', '动画', '减少动态'],
        run: ({ setMotion }) => setMotion('reduce'),
      },
    ]),
    'any',
  ),
]
