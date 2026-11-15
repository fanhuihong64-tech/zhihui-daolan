/**
 * 意图（⌘K 命令面板的"智能理解"）：一句话 → 动作 + 对象类型 + 槽位 + 置信分。
 *
 * 这里只定义结构，解析器在 @zhijing/intent：默认是本地规则引擎（无模型可用），
 * 以后接入大模型提供方或本地向量检索（pgvector）时，它们的输出也必须符合这份 schema，
 * 再与规则结果融合。服务端若提供解析接口，返回值同样用它校验。
 */

import { z } from 'zod'

/** 动词：意图的"做什么" */
export const INTENT_VERBS = [
  'open',
  'list',
  'create',
  'assign',
  'invite',
  'disable',
  'delete',
  'publish',
  'rollback',
  'reboot',
  'switch',
  'set',
  'markRead',
  'move',
  'import',
  'generate',
  'ask',
] as const
export type IntentVerb = (typeof INTENT_VERBS)[number]

/** 对象类型：意图的"对什么" */
export const INTENT_OBJECTS = [
  'home',
  'project',
  'space',
  'poi',
  'device',
  'content',
  'release',
  'insight',
  'member',
  'role',
  'audit',
  'org',
  'notification',
  'theme',
  'motion',
  'deviceSlot',
  'introSheet',
  'voice',
  'knowledge',
  'terminal',
  'phrasebook',
  'assist',
] as const
export type IntentObject = (typeof INTENT_OBJECTS)[number]

/** 可指代、可搜索的实体类型（命中后进槽位） */
export const ENTITY_TYPES = ['project', 'space', 'poi', 'device', 'member', 'role'] as const
export type EntityType = (typeof ENTITY_TYPES)[number]

export const entityRefSchema = z.object({
  type: z.enum(ENTITY_TYPES),
  id: z.string().min(1),
  name: z.string(),
})
export type EntityRef = z.infer<typeof entityRefSchema>

/** 时间范围：[from, to)，UTC ISO；label 是给人看的原话归一（如"上周"） */
export const timeRangeSchema = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string(),
})
export type TimeRange = z.infer<typeof timeRangeSchema>

export const intentSlotsSchema = z.object({
  project: entityRefSchema.optional(),
  space: entityRefSchema.optional(),
  poi: entityRefSchema.optional(),
  device: entityRefSchema.optional(),
  member: entityRefSchema.optional(),
  role: entityRefSchema.optional(),
  /** 状态词归一后的值：offline / online / fault / unread / pending / published */
  status: z.string().optional(),
  timeRange: timeRangeSchema.optional(),
  /** 设置类动作的取值（如 theme=dark） */
  value: z.string().optional(),
  /** 数量（「新建 5 个设备位」的 5），1–200 */
  count: z.int().min(1).max(200).optional(),
  /** 新对象的名称（「新建点位叫 观景台」的「观景台」） */
  name: z.string().min(1).max(60).optional(),
  /** 参照点位（「把 A 移到 B 附近」的 B） */
  near: entityRefSchema.optional(),
})
export type IntentSlots = z.infer<typeof intentSlotsSchema>

/** 一条候选意图 */
export const intentSchema = z.object({
  /** 动作 ID（动作目录里登记，如 device.list） */
  action: z.string().min(1),
  verb: z.enum(INTENT_VERBS),
  object: z.enum(INTENT_OBJECTS),
  slots: intentSlotsSchema,
  /** 0–1；低于澄清阈值时面板给出 2–3 个候选让用户选，不直接执行 */
  confidence: z.number().min(0).max(1),
  /** 「理解为：…」 */
  explanation: z.string(),
  /** 哪些解析器给出了它（rules / llm / vector），融合后可能多个 */
  sources: z.array(z.string()).min(1),
  /** 危险动作（删除、发布、改权限…）：执行前必须二次确认 */
  confirm: z.boolean().optional(),
  /** 还缺的必填槽位（如新建点位缺空间） */
  missing: z.array(z.string()).optional(),
  /** 当前角色无权执行：说明原因（面板置灰显示，不执行） */
  denied: z.string().optional(),
})
export type Intent = z.infer<typeof intentSchema>
