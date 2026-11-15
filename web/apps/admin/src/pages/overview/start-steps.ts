import type { ProjectProgress } from '@zhijing/contract'

/**
 * 项目首页「下一步」与「新建项目」向导共用的步骤推导（纯函数，单测覆盖）。
 *
 * 六件事按真实做事顺序排：传平面图 → 放第一个点位 → 写介绍 → 生成讲解 → 建设备位 → 发布。
 * 首页只亮第一件没做的事；向导按同样的完成口径推到第一个没做完的步。
 * 完成度一律从 ProjectProgress 推，向导不另存一份进度：中途关页再进，接着往下走。
 */

export type StepKey = 'basemap' | 'poi' | 'intro' | 'audio' | 'slots' | 'release'

export type TrackStatus = 'done' | 'current' | 'todo'

/** 轨道：正在看的那一步永远带环（即使已经做完）；做完了且不在看才是实心。 */
export function wizardTrackStatus(
  key: WizardStepKey,
  current: WizardStepKey,
  done: boolean,
): TrackStatus {
  if (key === current) return 'current'
  return done ? 'done' : 'todo'
}

/** 轨道的读屏文字：正在看的那步要把「已完成」和「正在看」都说出来。 */
export function wizardTrackLabel(label: string, status: TrackStatus, done: boolean): string {
  if (status === 'current') return done ? `${label}：已完成，正在看` : `${label}：正在看`
  return status === 'done' ? `${label}：已完成` : `${label}：还没到`
}

/** 建项目向导的五步（起名单独算，项目建好后不再回头）。 */
export type WizardStepKey = 'name' | 'basemap' | 'poi' | 'slots' | 'release'

export const WIZARD_STEPS: readonly { key: WizardStepKey; label: string }[] = [
  { key: 'name', label: '起名' },
  { key: 'basemap', label: '传平面图' },
  { key: 'poi', label: '放点位' },
  { key: 'slots', label: '建设备位' },
  { key: 'release', label: '发布' },
]

export interface NextStep {
  key: StepKey
  /** 这一件事叫什么（也是主按钮上的字，动词 + 结果） */
  title: string
  /** 首页重点卡上的一行：说清还差什么，不和按钮重复 */
  headline: string
  done: boolean
}

/** 发布后又改过内容，算没发布完；从没发布过也没有改动时间时，只看有没有发布过。 */
export function changedSinceRelease(p: ProjectProgress): boolean {
  return (
    p.lastReleaseAt !== null &&
    p.contentChangedAt !== null &&
    new Date(p.contentChangedAt) > new Date(p.lastReleaseAt)
  )
}

export function basemapDone(p: ProjectProgress): boolean {
  return p.basemaps > 0
}

export function firstPoiDone(p: ProjectProgress): boolean {
  return p.pois > 0
}

export function introDone(p: ProjectProgress): boolean {
  return p.pois > 0 && Math.max(0, p.pois - p.poisWithIntro) === 0
}

export function audioDone(p: ProjectProgress): boolean {
  return p.poisWithIntro > 0 && Math.max(0, p.poisWithIntro - p.poisWithAudio) === 0
}

export function slotsDone(p: ProjectProgress): boolean {
  return p.slots > 0
}

export function releaseDone(p: ProjectProgress): boolean {
  return p.lastReleaseAt !== null && !changedSinceRelease(p)
}

/** 六件事与各自的完成口径，顺序即做事顺序。 */
export function deriveNextSteps(p: ProjectProgress): NextStep[] {
  const steps: NextStep[] = [
    { key: 'basemap', title: '传平面图', headline: '还差一张平面图', done: basemapDone(p) },
    { key: 'poi', title: '放第一个点位', headline: '还差一个点位', done: firstPoiDone(p) },
    { key: 'intro', title: '写介绍', headline: '还差一段介绍', done: introDone(p) },
    { key: 'audio', title: '生成讲解', headline: '还差讲解音频', done: audioDone(p) },
    { key: 'slots', title: '建设备位', headline: '还差一个设备位', done: slotsDone(p) },
    {
      key: 'release',
      title: p.lastReleaseAt === null ? '发布第一版' : '发布改动',
      headline: p.lastReleaseAt === null ? '内容还没发布' : '改动还没发布',
      done: releaseDone(p),
    },
  ]
  return steps
}

/** 第一件没做的事；全部做完返回 null（首页整块收起，不占位）。 */
export function nextStepOf(p: ProjectProgress): NextStep | null {
  return deriveNextSteps(p).find((step) => !step.done) ?? null
}

export interface StepTarget {
  to: '/projects/new' | '/content' | '/release'
  search: Record<string, string>
}

/**
 * 每一步去做的地方：向导里能做的回向导对应步（续作按进度自动落到那一步），
 * 写介绍、生成讲解去内容页对应标签；发布后再改过的去发布页看版本与下发。
 */
export function targetOfStep(key: StepKey, p: ProjectProgress): StepTarget {
  const project = p.projectId
  switch (key) {
    case 'basemap':
    case 'poi':
    case 'slots':
      return { to: '/projects/new', search: { project, p: project } }
    case 'intro':
      return { to: '/content', search: { p: project, tab: 'import' } }
    case 'audio':
      return { to: '/content', search: { p: project, tab: 'voice' } }
    case 'release':
      return p.lastReleaseAt === null
        ? { to: '/projects/new', search: { project, p: project } }
        : { to: '/release', search: { p: project } }
  }
}

/**
 * 向导续作：项目已建好后，从第一个没做完的步继续。
 * 写介绍、生成讲解不在向导里（在内容页），所以只看这四步；都做完就从「发布」进。
 */
export function wizardResumeStep(p: ProjectProgress): WizardStepKey {
  if (!basemapDone(p)) return 'basemap'
  if (!firstPoiDone(p)) return 'poi'
  if (!slotsDone(p)) return 'slots'
  return 'release'
}
