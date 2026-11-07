/**
 * /_preview 的模拟数据：常德地区四个导览项目，合计 134 台设备、128 台在线。
 * 只给预览页用，不代表真实接口形状（真实数据在 M1 接入）。
 */
import type { StatusKind } from '@zhijing/ui'

export interface Project {
  id: string
  name: string
  devices: number
}

export const projects: readonly Project[] = [
  { id: 'hsr', name: '常德高铁站', devices: 48 },
  { id: 'lyh', name: '柳叶湖景区', devices: 36 },
  { id: 'hosp', name: '常德市第一人民医院', devices: 30 },
  { id: 'museum', name: '常德市博物馆', devices: 20 },
]

export const fleet = { total: 134, online: 128 }

/** 近 7 天导览次数（11 月 1 日—7 日），今日截至 20:30 */
export const visits = [
  { day: '11/1', label: '周日', value: 2846 },
  { day: '11/2', label: '周一', value: 3120 },
  { day: '11/3', label: '周二', value: 2654 },
  { day: '11/4', label: '周三', value: 2712 },
  { day: '11/5', label: '周四', value: 2980 },
  { day: '11/6', label: '周五', value: 3279 },
  { day: '11/7', label: '今日', value: 3482 },
] as const

export const visitsPrevWeek = 19410

export interface Device {
  id: string
  spot: string
  project: string
  code: string
  status: StatusKind
  version: string
  lastSeen: string
  model: string
  screen: string
  ip: string
  os: string
  storage: string
  serial: string
}

const base = {
  model: 'ZJ-T55 立式触摸屏',
  screen: '55 英寸 · 1080×1920 竖屏',
  os: '知径终端 1.4.2',
}

export const devices: readonly Device[] = [
  {
    ...base,
    id: 'd01',
    spot: 'B2-东出口',
    project: '常德高铁站',
    code: '7KQM-4HXP',
    status: 'offline',
    version: 'v57',
    lastSeen: '3 小时前',
    ip: '10.12.4.31',
    storage: '41.2 / 64 GB',
    serial: 'T55-2409-0318',
  },
  {
    ...base,
    id: 'd02',
    spot: '2F-候车厅 A 区',
    project: '常德高铁站',
    code: 'R3VN-8CTD',
    status: 'online',
    version: 'v57',
    lastSeen: '刚刚',
    ip: '10.12.4.18',
    storage: '38.6 / 64 GB',
    serial: 'T55-2409-0302',
  },
  {
    ...base,
    id: 'd03',
    spot: '1F-进站口',
    project: '常德高铁站',
    code: 'M9EW-2JKF',
    status: 'online',
    version: 'v57',
    lastSeen: '刚刚',
    ip: '10.12.4.11',
    storage: '36.9 / 64 GB',
    serial: 'T55-2409-0296',
  },
  {
    ...base,
    id: 'd04',
    spot: '1F-出站换乘厅',
    project: '常德高铁站',
    code: 'H4PL-7QXA',
    status: 'warning',
    version: 'v56',
    lastSeen: '1 分钟前',
    ip: '10.12.4.24',
    storage: '60.1 / 64 GB',
    serial: 'T55-2409-0311',
  },
  {
    ...base,
    id: 'd05',
    spot: '1F-门诊大厅',
    project: '常德市第一人民医院',
    code: 'W2TC-9MRB',
    status: 'warning',
    version: 'v31',
    lastSeen: '刚刚',
    ip: '172.16.8.40',
    storage: '60.2 / 64 GB',
    serial: 'T55-2405-1127',
  },
  {
    ...base,
    id: 'd06',
    spot: '3F-住院部电梯厅',
    project: '常德市第一人民医院',
    code: 'F6KD-3VNE',
    status: 'online',
    version: 'v31',
    lastSeen: '刚刚',
    ip: '172.16.8.52',
    storage: '29.4 / 64 GB',
    serial: 'T55-2405-1133',
  },
  {
    ...base,
    id: 'd07',
    spot: '急诊入口',
    project: '常德市第一人民医院',
    code: 'C8XR-5HWT',
    status: 'online',
    version: 'v31',
    lastSeen: '2 分钟前',
    ip: '172.16.8.44',
    storage: '31.0 / 64 GB',
    serial: 'T55-2405-1129',
  },
  {
    ...base,
    model: 'ZJ-O43 户外立牌',
    screen: '43 英寸 · 1080×1920 竖屏',
    id: 'd08',
    spot: '东门游客中心',
    project: '柳叶湖景区',
    code: 'P5JA-6YLC',
    status: 'online',
    version: 'v42',
    lastSeen: '刚刚',
    ip: '192.168.20.15',
    storage: '22.7 / 32 GB',
    serial: 'O43-2407-0058',
  },
  {
    ...base,
    model: 'ZJ-O43 户外立牌',
    screen: '43 英寸 · 1080×1920 竖屏',
    id: 'd09',
    spot: '白马湖码头',
    project: '柳叶湖景区',
    code: 'N7GU-4BQS',
    status: 'offline',
    version: 'v41',
    lastSeen: '昨天 18:42',
    ip: '192.168.20.27',
    storage: '19.3 / 32 GB',
    serial: 'O43-2407-0063',
  },
  {
    ...base,
    model: 'ZJ-O43 户外立牌',
    screen: '43 英寸 · 1080×1920 竖屏',
    id: 'd10',
    spot: '环湖步道 3 号点',
    project: '柳叶湖景区',
    code: 'K2MZ-8RFD',
    status: 'online',
    version: 'v42',
    lastSeen: '刚刚',
    ip: '192.168.20.31',
    storage: '20.1 / 32 GB',
    serial: 'O43-2407-0071',
  },
  {
    ...base,
    id: 'd11',
    spot: '序厅',
    project: '常德市博物馆',
    code: 'T9HB-2WKE',
    status: 'online',
    version: 'v18',
    lastSeen: '刚刚',
    ip: '10.40.1.12',
    storage: '27.5 / 64 GB',
    serial: 'T55-2402-0417',
  },
  {
    ...base,
    id: 'd12',
    spot: '2F-城头山专题展',
    project: '常德市博物馆',
    code: 'V4QC-7NJP',
    status: 'online',
    version: 'v18',
    lastSeen: '刚刚',
    ip: '10.40.1.19',
    storage: '26.8 / 64 GB',
    serial: 'T55-2402-0421',
  },
  {
    ...base,
    id: 'd13',
    spot: '3F-南出发层值机区',
    project: '常德高铁站',
    code: 'E3LW-9TXM',
    status: 'online',
    version: 'v57',
    lastSeen: '刚刚',
    ip: '10.12.4.37',
    storage: '35.2 / 64 GB',
    serial: 'T55-2409-0324',
  },
  {
    ...base,
    id: 'd14',
    spot: '地下停车场 P1',
    project: '常德高铁站',
    code: 'Y8DF-3KCU',
    status: 'online',
    version: 'v57',
    lastSeen: '刚刚',
    ip: '10.12.4.42',
    storage: '34.0 / 64 GB',
    serial: 'T55-2409-0329',
  },
]

/** 各项目当前最新内容版本（低于它的设备显示"待更新"） */
export const latestVersion: Record<string, string> = {
  常德高铁站: 'v57',
  柳叶湖景区: 'v42',
  常德市第一人民医院: 'v31',
  常德市博物馆: 'v18',
}

export interface Todo {
  id: string
  kind: 'offline' | 'review' | 'license' | 'storage' | 'activate'
  title: string
  meta: string
  action: string
}

export const todos: readonly Todo[] = [
  {
    id: 't1',
    kind: 'offline',
    title: 'B2-东出口 离线 3 小时',
    meta: '常德高铁站 · 7KQM-4HXP',
    action: '排查',
  },
  {
    id: 't2',
    kind: 'review',
    title: '春节导览主题 待审核',
    meta: '柳叶湖景区 · 12 个页面 · 李静提交',
    action: '去审核',
  },
  {
    id: 't3',
    kind: 'license',
    title: '设备授权 12 天后到期',
    meta: '常德市第一人民医院 · 30 台',
    action: '续期',
  },
  {
    id: 't4',
    kind: 'storage',
    title: '1F-门诊大厅 存储剩余 6%',
    meta: '常德市第一人民医院 · W2TC-9MRB',
    action: '清理',
  },
  {
    id: 't5',
    kind: 'activate',
    title: '3 个设备位待激活',
    meta: '常德市博物馆 · 安装已完成',
    action: '激活',
  },
]

export interface Release {
  id: string
  version: string
  project: string
  summary: string
  scope: string
  by: string
  at: string
  state: 'done' | 'running' | 'rolledBack'
  progress?: string
}

export const releases: readonly Release[] = [
  {
    id: 'r1',
    version: 'v42',
    project: '柳叶湖景区',
    summary: '新增白马湖夜游路线与 3 个讲解点',
    scope: '36 台',
    by: '周晓峰',
    at: '今天 16:20',
    state: 'running',
    progress: '33 / 36',
  },
  {
    id: 'r2',
    version: 'v57',
    project: '常德高铁站',
    summary: '更新 11 月列车时刻与换乘指引',
    scope: '48 台',
    by: '范辉鸿',
    at: '今天 09:05',
    state: 'done',
  },
  {
    id: 'r3',
    version: 'v31',
    project: '常德市第一人民医院',
    summary: '门诊楼层索引调整：心内科迁至 4F',
    scope: '30 台',
    by: '李静',
    at: '昨天 17:48',
    state: 'done',
  },
  {
    id: 'r4',
    version: 'v18',
    project: '常德市博物馆',
    summary: '城头山专题展上线，替换临展导览',
    scope: '20 台',
    by: '周晓峰',
    at: '11 月 4 日',
    state: 'rolledBack',
  },
]
