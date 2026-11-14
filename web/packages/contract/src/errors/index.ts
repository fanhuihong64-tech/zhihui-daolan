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
  DEVICE_TYPE_NOT_FOUND: {
    status: 404,
    reason: '设备类型不存在、已停用或本项目不用',
    action: '重新选择一个设备类型',
  },
  NAME_TAKEN: {
    status: 409,
    reason: '这个名称或标识已经被占用',
    action: '换一个名称或标识后重新提交',
    data: z.object({ field: z.string() }),
  },
  PLATFORM_ONLY: {
    status: 403,
    reason: '这项操作只能在平台总控里进行',
    action: '回到平台总控后再操作',
  },
  SYSTEM_ACCESS_DENIED: {
    status: 403,
    reason: '当前账号没有系统层访问权',
    action: '回到你负责的项目；需要看系统设置或成员时联系管理员调整角色',
  },
  PROJECT_ACCESS_DENIED: {
    status: 403,
    reason: '这个项目不在你的数据范围里',
    action: '从你负责的项目里选一个；需要进入其他项目时联系管理员调整数据范围',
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
  // ── 空间编辑撤回（二期 2C） ──
  OPERATION_NOT_FOUND: {
    status: 404,
    reason: '找不到这条操作记录',
    action: '刷新地图后重新操作；记录可能已超过保留期限被清理',
  },
  OPERATION_ALREADY_UNDONE: {
    status: 409,
    reason: '这次操作已经撤回过了',
    action: '刷新地图查看当前状态，不要重复撤回',
  },
  OPERATION_CONFLICT: {
    status: 409,
    reason: '这些对象在这次操作之后又被改过，不能直接撤回',
    action: '先确认地图上的最新位置；确实要回到更早的状态，请手动调整',
    data: z.object({ targetIds: z.array(z.string()) }),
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
  POI_TYPE_NOT_FOUND: {
    status: 404,
    reason: '点位类型不存在或已被删除',
    action: '刷新类型列表后重新选择',
    data: z.object({ typeId: z.string() }),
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
  DEVICE_SLOT_BINDING_CHANGED: {
    status: 409,
    reason: '设备位的绑定在确认期间发生了变化',
    action: '重新打开删除确认，核对当前绑定的设备后再操作',
    data: z.object({ slotId: z.string(), deviceId: z.string().nullable() }),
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
  TAKEAWAY_NOT_FOUND: {
    status: 404,
    reason: '这个二维码对应的内容不存在',
    action: '回到导览屏重新生成二维码',
  },
  TAKEAWAY_EXPIRED: {
    status: 410,
    reason: '这个二维码已过期（7 天有效）',
    action: '回到导览屏重新生成二维码',
  },
  TAKEAWAY_UNAVAILABLE: {
    status: 409,
    reason: '终端上的内容还没有对应的已发布版本，暂时不能生成二维码',
    action: '在后台发布后再试；终端照常离线导览',
    data: z.object({ detail: z.string() }),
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
  NOTICE_NOT_FOUND: {
    status: 404,
    reason: '公告不存在',
    action: '回到公告页刷新列表',
    data: z.object({ noticeId: z.string() }),
  },
  NOTICE_INVALID: {
    status: 422,
    reason: '公告内容不合要求',
    action: '按每一项的提示修改',
    data: z.object({
      issues: z.array(z.object({ field: z.string(), message: z.string() })),
    }),
  },
  SCHEDULED_PUBLISH_NOT_FOUND: {
    status: 404,
    reason: '待发布记录不存在',
    action: '回到发布页刷新待发布列表',
    data: z.object({ scheduledPublishId: z.string() }),
  },
  SCHEDULED_PUBLISH_STATE_INVALID: {
    status: 409,
    reason: '待发布当前的状态不能做这个操作',
    action: '刷新后按页面上可用的按钮操作',
    data: z.object({ status: z.string() }),
  },
  SCHEDULED_PUBLISH_TIME_INVALID: {
    status: 422,
    reason: '计划时间不合要求',
    action: '计划时间要晚于现在、且在 90 天以内',
    data: z.object({ detail: z.string() }),
  },
  INSIGHT_RANGE_INVALID: {
    status: 422,
    reason: '时间范围不合要求',
    action: '结束日期不能早于开始日期，范围最长 366 天',
    data: z.object({ detail: z.string() }),
  },
  CUSTOMIZE_NOT_FOUND: {
    status: 404,
    reason: '定制方案不存在',
    action: '回到终端外观页刷新',
  },
  CUSTOMIZE_INVALID: {
    status: 422,
    reason: '定制项不合要求',
    action: '按每一项的提示修改；品牌色可直接用建议的替代色',
    data: z.object({
      issues: z.array(
        z.object({ field: z.string(), message: z.string(), suggestion: z.string().optional() }),
      ),
    }),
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
  // ── 现场求助（feat/assist-call） ──
  ASSIST_REQUEST_NOT_FOUND: {
    status: 404,
    reason: '求助单不存在，或不在你能看的项目里',
    action: '回到求助记录刷新后再选',
    data: z.object({ requestId: z.string() }),
  },
  ASSIST_TRANSITION_INVALID: {
    status: 409,
    reason: '求助单的状态已经变了，这一步不能再做',
    action: '看一下求助单的最新状态：可能已被别人接单、解决或标为误报',
    data: z.object({ from: z.string(), to: z.string() }),
  },
  ASSIST_RECIPIENT_INVALID: {
    status: 422,
    reason: '通知接收人里有人没有处理求助的权限，或不在这个项目里',
    action: '从列表里重新勾选有「处理现场求助」权限的成员',
    data: z.object({ userIds: z.array(z.string()) }),
  },
  ASSIST_CALL_FORBIDDEN: {
    status: 403,
    reason: '只有接了这张单、正在用视频或语音处理的人才能通话',
    action: '先用「接听视频」或「接听语音」接单；别人接的单请让接单人处理',
    data: z.object({ requestId: z.string() }),
  },
  // ── 多语言内容、介绍表导入、媒体库、语音（M2 I4） ──
  LANGUAGE_INVALID: {
    status: 422,
    reason: '语种设置不正确',
    action: '保证恰好一个默认语种、语种标签合法，回退链不要指向自己或绕成圈',
    data: z.object({ detail: z.string() }),
  },
  POI_TEXT_NOT_FOUND: {
    status: 404,
    reason: '找不到这条多语言内容',
    action: '刷新内容表后重试；它可能已被导入撤销或删除',
  },
  MEDIA_NOT_FOUND: {
    status: 404,
    reason: '找不到这个媒体文件',
    action: '刷新媒体库后重试',
  },
  MEDIA_INVALID: {
    status: 422,
    reason: '无法识别这个媒体文件',
    action: '图片用 JPEG、PNG、WebP、AVIF，视频用 MP4（H.264 / H.265），音频用 MP3、M4A、Ogg、WAV',
    data: z.object({ detail: z.string() }),
  },
  POI_ICON_INVALID: {
    status: 422,
    reason: '这个图标文件用不了',
    action: '用 SVG 或 PNG，单个不超过 512 KB；SVG 里不能有脚本或外链，PNG 至少 48×48',
    data: z.object({ detail: z.string() }),
  },
  MEDIA_IN_USE: {
    status: 409,
    reason: '这个媒体还被引用着（点位、项目 Logo 或待机播放）',
    action: '先在引用处换掉或移除，再删除；也可以直接「替换文件」，引用处会自动用上新文件',
    data: z.object({ refCount: z.int() }),
  },
  MEDIA_UPLOAD_NOT_FOUND: {
    status: 404,
    reason: '这次上传已经过期或结束了',
    action: '重新选一次文件；还在传的会话 24 小时内有效',
  },
  MEDIA_UPLOAD_CONFLICT: {
    status: 409,
    reason: '这一片上传的位置不对',
    data: z.object({
      received: z.int().nonnegative().meta({ description: '服务端实际收到的字节数，从这里继续传' }),
    }),
    action: '按返回的 received 接着传下一片',
  },
  MEDIA_UPLOAD_INCOMPLETE: {
    status: 409,
    reason: '文件还没有传完',
    data: z.object({ received: z.int().nonnegative(), size: z.int().nonnegative() }),
    action: '把剩下的字节传完再点完成',
  },
  MEDIA_HASH_MISMATCH: {
    status: 422,
    reason: '传上去的文件和选中的文件对不上',
    data: z.object({
      expected: z.string(),
      actual: z.string(),
    }),
    action: '重新上传这个文件；文件可能在传输中被改动过',
  },
  IMPORT_NOT_FOUND: {
    status: 404,
    reason: '找不到这次导入',
    action: '回到内容页重新上传介绍表',
  },
  IMPORT_FILE_INVALID: {
    status: 422,
    reason: '读不出这张介绍表',
    action: '用 xlsx 或 csv 格式（不超过 20 MB、5 万行），第一页要有表头',
    data: z.object({ detail: z.string() }),
  },
  IMPORT_NOT_READY: {
    status: 409,
    reason: '这次导入的状态不允许这个操作',
    action: '已应用的导入不能再改映射；已撤销的导入不能再应用，请重新上传',
    data: z.object({ status: z.string() }),
  },
  IMPORT_UNDO_UNAVAILABLE: {
    status: 409,
    reason: '只能撤销项目最近一次已应用的导入',
    action: '如需回退更早的导入，在内容表里逐条查看修订历史并恢复',
  },
  IMPORT_HAS_UNRESOLVED_RED: {
    status: 409,
    reason: '还有必须先处理的行',
    action: '先处理标红的行（选候选、选新建或跳过、确认语种），处理完再确认导入',
    data: z.object({ redRows: z.int() }),
  },
  TTS_NOT_CONFIGURED: {
    status: 409,
    reason: '还没有配置语音提供方',
    action: '部署时启用 Edge 朗读边车（TTS_EDGE_URL）后再生成；启用前请联系平台管理员',
  },
  TTS_AUTH_FAILED: {
    status: 502,
    reason: '语音提供方拒绝了密钥',
    action: '朗读服务拒绝了凭据，请联系平台管理员检查语音配置',
  },
  TTS_QUOTA_EXCEEDED: {
    status: 429,
    reason: '语音合成额度已用完',
    action: '批次已暂停，额度恢复（下个自然月）或平台管理员调整朗读服务额度后可继续',
  },
  TTS_RATE_LIMITED: {
    status: 429,
    reason: '语音提供方限速',
    action: '系统会自动退避重试，无需处理',
  },
  TTS_BAD_SSML: {
    status: 422,
    reason: '讲解稿里有无法朗读的内容',
    action: '检查讲解稿与读音词典里的特殊符号后重新生成',
  },
  TTS_PROVIDER_DOWN: {
    status: 503,
    reason: '语音提供方暂时不可用',
    action:
      '系统会自动重试；持续失败时稍后在语音面板里点「重试」。用 Edge 朗读时多半是微软改了接口：升级边车（pip install -U edge-tts 或重建 tts-edge 镜像）',
  },
  MT_NOT_CONFIGURED: {
    status: 409,
    reason: '还没有配置机器翻译',
    action: '可以先导出翻译工作表交给译员填写，再用导入介绍表导回；机器翻译在模型网关接入后开放',
  },
  AUDIO_NOT_FOUND: {
    status: 404,
    reason: '找不到这条讲解音频',
    action: '刷新语音面板后重试',
  },
  // ── 常用短语库（实时语音翻译第一期） ──
  PHRASE_NOT_FOUND: {
    status: 404,
    reason: '找不到这条短语',
    action: '刷新短语库后重试；它可能已被删除',
  },
  PHRASE_CATEGORY_NOT_FOUND: {
    status: 404,
    reason: '找不到这个短语分类',
    action: '刷新短语库后重试；它可能已被删除',
  },
  PHRASE_CATEGORY_NOT_EMPTY: {
    status: 409,
    reason: '分类里还有短语',
    action: '先把这些短语移到别的分类或删除，再删分类',
    data: z.object({ phrases: z.int().nonnegative() }),
  },
  PHRASE_KEY_TAKEN: {
    status: 409,
    reason: '这个键在项目里已经有了',
    action: '分类键与短语意图键在项目内不能重复，换一个英文小写键',
    data: z.object({ key: z.string() }),
  },
  // ── 语音翻译提供方（实时语音翻译第一期第 2 步） ──
  TRANSLATE_PROVIDER_UNKNOWN: {
    status: 400,
    reason: '当前部署没有这个语音翻译提供方',
    action: '刷新页面，从列表里重新选择；没有可选的提供方时翻译会自动使用常用短语库',
    data: z.object({ provider: z.string() }),
  },
  TRANSLATE_PROVIDER_INCOMPLETE: {
    status: 400,
    reason: '语音翻译提供方的设置没填完整',
    action: '补上标出的必填项后再保存',
    data: z.object({ fields: z.array(z.string()) }),
  },
  // ── 知识库（M2 I5） ──
  KNOWLEDGE_ENTRY_NOT_FOUND: {
    status: 404,
    reason: '找不到这条知识条目',
    action: '刷新知识库后重试；它可能已被删除',
  },
  KNOWLEDGE_ENTRY_MANAGED: {
    status: 409,
    reason: '这条知识来自点位内容，随点位内容自动同步',
    action: '到「内容」里改点位的多语言内容；这里只能改标签、适用语种、有效期或停用',
  },
  KNOWLEDGE_DOCUMENT_INVALID: {
    status: 422,
    reason: '无法读取这个文档',
    action: '支持 txt、md、docx、pdf（带文字层，扫描件需先识别成文字），单个不超过 20 MB',
    data: z.object({ detail: z.string() }),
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
