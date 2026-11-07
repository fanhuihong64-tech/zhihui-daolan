/**
 * 错误目录（M0 实施计划 §4.2）：每个错误 = 唯一 key + 中文原因 + 建议操作 + HTTP 状态。
 * 响应只带 key（oRPC 的 code）与参数（data）；前端按目录渲染"原因 + 下一步"，界面上不出现错误码。
 */

import type { ErrorMap } from '@orpc/contract'
import { z } from 'zod'

export interface ErrorDefinition {
  /** HTTP 状态码 */
  status: number
  /** 给用户看的原因（中文） */
  reason: string
  /** 建议的下一步操作（中文） */
  action: string
  /** 错误参数的结构，前端可用来拼更具体的提示 */
  data?: z.ZodType
}

export const errorCatalog = {
  VALIDATION_FAILED: {
    status: 400,
    reason: '提交的内容不符合要求',
    action: '按提示修改标出的字段后重新提交',
    data: z.object({
      issues: z.array(
        z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }),
      ),
    }),
  },
  INVALID_CURSOR: {
    status: 400,
    reason: '翻页位置已失效',
    action: '回到第一页重新加载列表',
  },
  UNAUTHENTICATED: {
    status: 401,
    reason: '登录已过期或尚未登录',
    action: '重新登录后再试',
  },
  PERMISSION_DENIED: {
    status: 403,
    reason: '当前账号没有这项操作的权限',
    action: '联系管理员为你的角色开通相应权限',
    data: z.object({ permission: z.string() }),
  },
  FEATURE_NOT_ENABLED: {
    status: 403,
    reason: '当前套餐未开通这项功能',
    action: '联系管理员开通对应功能包',
    data: z.object({ feature: z.string() }),
  },
  INVALID_CREDENTIALS: {
    status: 401,
    reason: '账号或密码不正确',
    action: '检查后重新输入；连续输错多次账号会被临时锁定',
  },
  ACCOUNT_LOCKED: {
    status: 423,
    reason: '登录失败次数过多，账号已临时锁定',
    action: '等锁定解除后再试，或通过找回密码重设',
    data: z.object({ retryAfterSeconds: z.int().nonnegative() }),
  },
  ACCOUNT_DISABLED: {
    status: 403,
    reason: '账号已停用',
    action: '联系所在单位的管理员恢复账号',
  },
  INVALID_TWO_FACTOR_CODE: {
    status: 400,
    reason: '动态验证码不正确或已过期',
    action: '打开验证器 App 输入最新的 6 位数字，或使用一个恢复码',
  },
  TWO_FACTOR_NOT_ENABLED: {
    status: 409,
    reason: '账号还没有开启双因素验证',
    action: '先在账号安全里绑定验证器',
  },
  STEP_UP_REQUIRED: {
    status: 403,
    reason: '这项操作需要再次验证身份',
    action: '输入密码或动态验证码确认后继续',
  },
  WEAK_PASSWORD: {
    status: 400,
    reason: '密码强度不够',
    action: '按提示调整密码后重新提交',
    data: z.object({ rules: z.array(z.string()) }),
  },
  INVALID_RESET_TOKEN: {
    status: 400,
    reason: '重设链接无效或已过期',
    action: '重新发起找回密码',
  },
  NOT_A_MEMBER: {
    status: 403,
    reason: '你不是该单位的成员，或成员资格已停用',
    action: '切换到你所属的单位，或联系该单位管理员',
  },
  READ_ONLY_PREVIEW: {
    status: 403,
    reason: '正在以角色视角预览，只能查看',
    action: '退出预览后再进行修改',
  },
  GRANT_EXCEEDS_OWN: {
    status: 403,
    reason: '不能授予超出你自己权限或套餐范围的能力',
    action: '去掉标出的权限点后重新保存',
    data: z.object({ permissions: z.array(z.string()) }),
  },
  NOT_FOUND: {
    status: 404,
    reason: '要找的内容不存在或已被删除',
    action: '刷新页面确认，或到回收站查看',
  },
  PROJECT_NOT_FOUND: {
    status: 404,
    reason: '项目不存在或已被删除',
    action: '返回项目列表重新选择',
    data: z.object({ projectId: z.string() }),
  },
  SPACE_NOT_FOUND: {
    status: 404,
    reason: '空间不存在或已被删除',
    action: '返回空间列表重新选择',
    data: z.object({ spaceId: z.string() }),
  },
  SPACE_NOT_EMPTY: {
    status: 409,
    reason: '这个空间下还有子空间或点位',
    action: '先移走或删除其中的子空间与点位，再删除这个空间',
    data: z.object({ spaceId: z.string(), children: z.int(), pois: z.int() }),
  },
  SPACE_TREE_INVALID: {
    status: 422,
    reason: '空间层级不合法（不能放到自己或自己的下级里，也不能跨项目）',
    action: '换一个上级空间',
  },
  BASEMAP_NOT_FOUND: {
    status: 404,
    reason: '底图版本不存在或已被删除',
    action: '刷新底图版本列表后重新选择',
    data: z.object({ basemapId: z.string() }),
  },
  BASEMAP_INVALID: {
    status: 422,
    reason: '无法识别这张底图',
    action: '换成 JPEG、PNG、WebP 或 TIFF 格式的图片（不超过 5 亿像素）再上传',
    data: z.object({ detail: z.string() }),
  },
  BASEMAP_NOT_READY: {
    status: 409,
    reason: '这一版底图还没切片完成',
    action: '等切片完成后再切换到这一版',
    data: z.object({ basemapId: z.string(), status: z.string() }),
  },
  TILE_NOT_FOUND: {
    status: 404,
    reason: '没有这块瓦片',
    action: '地图会自动用上一级瓦片补位，无需处理',
  },
  GEOREF_INVALID: {
    status: 422,
    reason: '控制点无法求出配准',
    action: '至少给两个不重合的点；三个及以上时不要放在一条直线上',
    data: z.object({ detail: z.string() }),
  },
  POI_NOT_FOUND: {
    status: 404,
    reason: '点位不存在或已被删除',
    action: '刷新地图后重新选择',
    data: z.object({ poiId: z.string() }),
  },
  POI_CODE_TAKEN: {
    status: 409,
    reason: '这个编号在本空间里已被占用',
    action: '换一个编号，或先改掉占用它的点位',
    data: z.object({ code: z.string() }),
  },
  ROUTE_NETWORK_INVALID: {
    status: 422,
    reason: '路网数据不完整',
    action: '刷新编辑器后重画出问题的路段再保存',
    data: z.object({ detail: z.string() }),
  },
  DEVICE_NOT_FOUND: {
    status: 404,
    reason: '设备不存在或已被删除',
    action: '返回设备列表重新选择',
    data: z.object({ deviceId: z.string() }),
  },
  DEVICE_SLOT_NOT_FOUND: {
    status: 404,
    reason: '设备位不存在或已停用',
    action: '返回设备位列表重新选择',
    data: z.object({ slotId: z.string() }),
  },
  DEVICE_SLOT_OCCUPIED: {
    status: 409,
    reason: '这个设备位上已经有一台在役设备',
    action: '确认要换机时勾选「更换硬件」，旧设备会自动解绑',
    data: z.object({ slotId: z.string(), deviceId: z.string() }),
  },
  DEVICE_CODE_INVALID: {
    status: 404,
    reason: '设备码不存在或已过期',
    action: '核对终端屏幕上的 8 位设备码；设备码每 10 分钟更换一次，以屏幕当前显示为准',
  },
  ACTIVATION_CODE_INVALID: {
    status: 400,
    reason: '激活码不正确、已使用、已作废或已过期',
    action: '核对标签上的 12 位激活码；仍不行请在后台为该设备位重发激活码',
  },
  DEVICE_REGISTRATION_INVALID: {
    status: 401,
    reason: '终端注册已失效',
    action: '终端会自动重新注册并显示新的设备码',
  },
  DEVICE_AUTH_FAILED: {
    status: 401,
    reason: '设备身份校验失败',
    action: '终端会重新换取令牌；持续失败请在后台检查设备是否已被吊销或退役',
  },
  DEVICE_CREDENTIAL_REVOKED: {
    status: 401,
    reason: '设备凭据已被吊销',
    action: '终端会清掉本地凭据并回到设备码页；需要继续使用时在后台重新认领',
  },
  DEVICE_CLOCK_SKEW: {
    status: 401,
    reason: '终端时间与服务器相差太大',
    action: '终端会按服务器时间校准后自动重试；持续出现请检查终端的时区与网络时间',
    data: z.object({ serverTime: z.iso.datetime() }),
  },
  DEVICE_QUOTA_EXCEEDED: {
    status: 403,
    reason: '在役设备数已达授权上限',
    action: '退役不用的设备，或联系销售扩容设备授权',
    data: z.object({ limit: z.int().nonnegative() }),
  },
  DEVICE_RETIRED: {
    status: 409,
    reason: '设备已退役',
    action: '需要重新使用这台硬件时，在终端上重新激活',
  },
  COMMAND_NOT_FOUND: {
    status: 404,
    reason: '指令不存在',
    action: '返回设备详情查看指令记录',
    data: z.object({ commandId: z.string() }),
  },
  COMMAND_NOT_CANCELLABLE: {
    status: 409,
    reason: '指令已送达终端或已完结，不能取消',
    action: '等待终端回执；需要撤销效果时再下发一条相反的指令',
  },
  INVALID_COMMAND_PARAMS: {
    status: 400,
    reason: '指令参数不符合要求',
    action: '按提示修改参数后重新下发',
    data: z.object({ kind: z.string(), issues: z.array(z.string()) }),
  },
  RELEASE_NOT_FOUND: {
    status: 404,
    reason: '发布版本不存在',
    action: '回到发布页刷新版本列表',
    data: z.object({ releaseId: z.string() }),
  },
  RELEASE_NOT_READY: {
    status: 409,
    reason: '这个版本还没生成好或生成失败了',
    action: '等生成完成；失败的版本看原因修好内容后重新发布',
  },
  RELEASE_CHECK_FAILED: {
    status: 422,
    reason: '发布前检查没通过',
    action: '按清单把标出的问题改好后再发布',
    data: z.object({ issues: z.array(z.object({ code: z.string(), message: z.string() })) }),
  },
  RELEASE_IN_PROGRESS: {
    status: 409,
    reason: '这个项目有一个版本正在生成',
    action: '等它生成完再发布',
  },
  NO_PREVIOUS_RELEASE: {
    status: 409,
    reason: '没有可以回滚到的上一版',
    action: '至少要有两个生成好的版本才能回滚',
  },
  ROLLOUT_NOT_FOUND: {
    status: 404,
    reason: '下发记录不存在',
    action: '回到发布页刷新下发列表',
    data: z.object({ rolloutId: z.string() }),
  },
  ROLLOUT_STATE_INVALID: {
    status: 409,
    reason: '下发当前的状态不能做这个操作',
    action: '刷新后按页面上可用的按钮操作',
    data: z.object({ status: z.string() }),
  },
  ROLLOUT_NO_TARGETS: {
    status: 422,
    reason: '选中的范围里没有在役设备',
    action: '换一个目标范围，或先激活设备',
  },
  DEVICE_GROUP_NOT_FOUND: {
    status: 404,
    reason: '设备组不存在',
    action: '回到下发面板重新选择设备组',
  },
  ASSET_NOT_FOUND: {
    status: 404,
    reason: '文件不存在或已被删除',
    action: '刷新页面；如果仍然缺失，重新上传该文件',
    data: z.object({ assetId: z.string() }),
  },
  MEMBER_NOT_FOUND: {
    status: 404,
    reason: '成员不存在或已被移除',
    action: '返回成员列表重新选择',
    data: z.object({ memberId: z.string() }),
  },
  ROLE_NOT_FOUND: {
    status: 404,
    reason: '角色不存在或当前单位不可用',
    action: '返回角色列表重新选择',
    data: z.object({ roleKey: z.string() }),
  },
  MEMBER_ALREADY_EXISTS: {
    status: 409,
    reason: '这个账号已经是本单位成员',
    action: '在成员列表里找到他并修改角色',
  },
  ROLE_NOT_EDITABLE: {
    status: 409,
    reason: '内置角色不能修改',
    action: '复制为自定义角色后再调整',
  },
  LAST_ADMIN: {
    status: 409,
    reason: '这是本单位最后一位管理员',
    action: '先给另一位成员授予管理员角色，再调整这位',
  },
  VERSION_CONFLICT: {
    status: 409,
    reason: '内容已被他人修改',
    action: '查看最新版本，合并你的修改后再保存',
    data: z.object({
      currentVersion: z.int().nonnegative(),
      updatedAt: z.string(),
      updatedBy: z.string().nullable(),
    }),
  },
  IDEMPOTENCY_KEY_REUSED: {
    status: 422,
    reason: '同一个操作标识被用于不同的提交内容',
    action: '刷新页面后重新发起操作',
  },
  IDEMPOTENCY_IN_PROGRESS: {
    status: 409,
    reason: '同一个操作正在处理中',
    action: '稍等几秒再刷新查看结果，不要重复提交',
  },
  RATE_LIMITED: {
    status: 429,
    reason: '操作太频繁了',
    action: '稍等片刻再试',
    data: z.object({ retryAfterSeconds: z.int().nonnegative() }),
  },
  INTERNAL_ERROR: {
    status: 500,
    reason: '服务器出了点问题',
    action: '稍后重试；如果一直出现，把页面右下角的追踪号发给技术支持',
  },
  SERVICE_UNAVAILABLE: {
    status: 503,
    reason: '服务正在维护或暂时不可用',
    action: '稍后重试',
  },
} as const satisfies Record<string, ErrorDefinition>

export type ErrorKey = keyof typeof errorCatalog

export const ERROR_KEYS = Object.keys(errorCatalog) as ErrorKey[]

type ErrorMapFor<K extends ErrorKey> = {
  [P in K]: (typeof errorCatalog)[P] extends { data: infer D extends z.ZodType }
    ? { status: number; message: string; data: D }
    : { status: number; message: string }
}

/** 从错误目录挑出若干 key，转成 oRPC 的 errorMap（message 用中文原因）。 */
export function errorsFor<const K extends ErrorKey>(...keys: K[]): ErrorMapFor<K> {
  const map: Record<string, { status: number; message: string; data?: z.ZodType }> = {}
  for (const key of keys) {
    const def: ErrorDefinition = errorCatalog[key]
    map[key] = def.data
      ? { status: def.status, message: def.reason, data: def.data }
      : { status: def.status, message: def.reason }
  }
  return map as ErrorMapFor<K> & ErrorMap
}

/** 每个接口都可能返回的通用错误。 */
export const commonErrors = errorsFor(
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'FEATURE_NOT_ENABLED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
)

/** 前端渲染错误时取用：key → 原因 + 下一步。未知 key 回落到 INTERNAL_ERROR。 */
export function describeError(key: string): { reason: string; action: string } {
  const def: ErrorDefinition =
    key in errorCatalog ? errorCatalog[key as ErrorKey] : errorCatalog.INTERNAL_ERROR
  return { reason: def.reason, action: def.action }
}
