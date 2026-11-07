import type {
  EntityRef,
  EntityType,
  Intent,
  IntentObject,
  IntentSlots,
  IntentVerb,
} from '@zhijing/contract'

export type { EntityRef, EntityType, Intent, IntentObject, IntentSlots, IntentVerb }

/** 可被搜索、可进槽位的实体（由调用方从只读接口装载） */
export interface EntityRecord extends EntityRef {
  /** 别名、简称、编号（如项目代码、设备资产编号） */
  aliases?: readonly string[]
  /** 所属项目（空间、点位、设备） */
  projectId?: string
  /** 给人看的补充信息（所属项目名、编号） */
  meta?: string
}

/** 个性化排序（frecency）读接口：键 → 0–1 的热度 */
export interface FrecencyReader {
  score(key: string, now: Date): number
}

/** 解析时的上下文：默认槽位、指代、权限、个性化 */
export interface IntentContext {
  now: Date
  /** IANA 时区，按它算"今天""上周" */
  timeZone: string
  /** 当前角色生效的权限点（已含套餐过滤） */
  permissions: ReadonlySet<string>
  /** 当前项目：项目内动作的默认槽位 */
  currentProject?: EntityRef | undefined
  /** 当前项目里默认的空间（只有一个空间时就是它） */
  currentSpace?: EntityRef | undefined
  /** 当前所在页面的模块 */
  currentModule?: IntentObject | undefined
  /** 当前选中的对象：「它」「这个」指代它 */
  selection?: EntityRef | undefined
  entities: readonly EntityRecord[]
  frecency?: FrecencyReader | undefined
}

/** 动作目录里的一条：意图解析的"目标空间" */
export interface ActionDef {
  id: string
  /** 接受的动词；第一个是规范动词 */
  verbs: readonly IntentVerb[]
  object: IntentObject
  /** 没有动词、只说了对象或实体时，是否可以作为默认动作（如"设备" → 打开设备列表） */
  defaultForObject?: boolean
  /** 必填槽位：缺了会进 missing（项目类槽位可由上下文补） */
  requires?: readonly (keyof IntentSlots)[]
  /** 可选槽位：句子里出现了才算"贴合" */
  accepts?: readonly (keyof IntentSlots)[]
  /** 所需权限点；没有则任何登录用户可用 */
  permission?: string
  /** 危险动作：执行前二次确认 */
  confirm?: boolean
  /** 「理解为」模板：{前缀<槽位>后缀}，槽位为空时整段省略；槽位名 project space poi device member role status time value count */
  explain: string
  /** 动作在列表里的短标题（不含槽位） */
  label: string
}

/** 解析器：规则、大模型、向量检索都实现它 */
export interface IntentProvider {
  readonly id: string
  /** 融合权重（0–1）：规则 1，大模型 0.9，向量 0.7 */
  readonly weight: number
  parse(
    text: string,
    ctx: IntentContext,
    catalog: readonly ActionDef[],
  ): Promise<Intent[]> | Intent[]
}

export interface ParseResult {
  /** 排好序的候选 */
  intents: Intent[]
  /** 需要用户在 2–3 个候选里选，不能直接执行 */
  clarify: boolean
  /** 首选（clarify 为 false 时可直接执行） */
  top?: Intent | undefined
}
