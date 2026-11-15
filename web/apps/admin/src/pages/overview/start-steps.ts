import type { ProjectProgress } from '@zhijing/contract'

type StepTo = '/space' | '/content' | '/devices' | '/release'

export interface Step {
  key: string
  title: string
  /** 短状态：数字或短语，不写因果解释 */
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
      detail: p.basemaps ? `${p.basemaps} 个空间` : '未上传',
      done: p.basemaps > 0,
      action: '去传底图',
      to: '/space',
    },
    {
      key: 'poi',
      title: '落点位',
      detail: p.pois ? `${p.pois} 个点位` : '未落点位',
      done: p.pois > 0,
      action: '去落点',
      to: '/space',
    },
    {
      key: 'intro',
      title: '写介绍',
      detail:
        p.pois === 0 ? '待落点位' : missingIntro ? `${missingIntro} 个未写` : `${p.pois} 个已写`,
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
          ? '待写介绍'
          : missingAudio
            ? `${missingAudio} 个未生成`
            : `${p.poisWithAudio} 个已生成`,
      done: p.poisWithIntro > 0 && missingAudio === 0,
      action: '生成音频',
      to: '/content',
      search: { tab: 'voice' },
    },
    {
      key: 'slots',
      title: '建设备位',
      detail: p.slots ? `${p.slots} 个设备位 · ${p.devices} 台已激活` : '未建设备位',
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
          ? '未发布'
          : changedSinceRelease
            ? '已改动'
            : `第 ${p.lastReleaseSeq} 版`,
      done: p.lastReleaseAt !== null && !changedSinceRelease,
      action: '去发布',
      to: '/release',
    },
  ]
}
