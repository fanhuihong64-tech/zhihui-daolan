import type { ProjectProgress } from '@zhijing/contract'
import { formatMoment } from '../format.ts'

type StepTo = '/space' | '/content' | '/devices' | '/release'

export interface Step {
  key: string
  title: string
  /** 按真实状态写的一句话（完成了什么 / 还差什么） */
  detail: string
  done: boolean
  action: string
  to: StepTo
  search?: Record<string, string>
}

/**
 * 开局引导（项目概览顶部）：按做事顺序，从真实状态推出每一步完成没有。
 * 没底图→传底图；没点位→落点；没介绍→导入；没音频→生成；没设备位→建设备位；未发布或发布后又改过→发布。
 */
export function deriveSteps(p: ProjectProgress): Step[] {
  const changedSinceRelease =
    p.lastReleaseAt !== null &&
    p.contentChangedAt !== null &&
    new Date(p.contentChangedAt) > new Date(p.lastReleaseAt)
  const missingIntro = Math.max(0, p.pois - p.poisWithIntro)
  const missingAudio = Math.max(0, p.poisWithIntro - p.poisWithAudio)
  return [
    {
      key: 'basemap',
      title: '传底图',
      detail: p.basemaps
        ? `${p.basemaps} 个空间已有底图`
        : '先上传园区或楼层的底图，点位和设备都落在底图上',
      done: p.basemaps > 0,
      action: '去传底图',
      to: '/space',
    },
    {
      key: 'poi',
      title: '落点位',
      detail: p.pois ? `已落 ${p.pois} 个点位` : '在底图上点出入口、展厅、卫生间等位置',
      done: p.pois > 0,
      action: '去落点',
      to: '/space',
    },
    {
      key: 'intro',
      title: '写介绍',
      detail:
        p.pois === 0
          ? '落好点位后，用介绍表一次导入'
          : missingIntro
            ? `还有 ${missingIntro} 个点位没有介绍`
            : `${p.pois} 个点位都有介绍`,
      done: p.pois > 0 && missingIntro === 0,
      action: '导入介绍',
      to: '/content',
      search: { tab: 'import' },
    },
    {
      key: 'audio',
      title: '生成讲解',
      detail:
        p.poisWithIntro === 0
          ? '有了介绍就能一键生成讲解音频'
          : missingAudio
            ? `还有 ${missingAudio} 个点位没有讲解音频`
            : `${p.poisWithAudio} 个点位都有讲解音频`,
      done: p.poisWithIntro > 0 && missingAudio === 0,
      action: '生成音频',
      to: '/content',
      search: { tab: 'voice' },
    },
    {
      key: 'slots',
      title: '建设备位',
      detail: p.slots
        ? `${p.slots} 个设备位，已激活 ${p.devices} 台`
        : '按安装位置建设备位，拿激活码给现场装机',
      done: p.slots > 0,
      action: '建设备位',
      to: '/devices',
      search: { create: '1' },
    },
    {
      key: 'release',
      title: '发布',
      detail:
        p.lastReleaseAt === null
          ? '还没发布过，终端上还看不到这些内容'
          : changedSinceRelease
            ? `第 ${p.lastReleaseSeq} 版之后内容又改过，需要重新发布`
            : `第 ${p.lastReleaseSeq} 版 · ${formatMoment(p.lastReleaseAt)}`,
      done: p.lastReleaseAt !== null && !changedSinceRelease,
      action: '去发布',
      to: '/release',
    },
  ]
}
