/**
 * 权限点（M0 实施计划 §6.2）：格式 `模块.对象.操作`，全平台在此统一登记。
 * 每个接口在 meta.permission 声明所需权限点；新功能必须先登记权限点，
 * 契约测试会检查每个非公开接口都声明了已登记的权限点。
 */

export const PERMISSION_PATTERN = /^[a-z][a-z0-9]*\.[a-z][a-z0-9]*\.[a-z][a-z0-9]*$/

export const permissionCatalog = {
  // identity：组织、成员、角色、会话、审计
  'identity.organization.read': '查看组织信息',
  'identity.organization.update': '修改组织信息',
  'identity.member.read': '查看成员',
  'identity.member.invite': '邀请成员',
  'identity.member.update': '修改成员信息与角色',
  'identity.member.remove': '移除成员',
  'identity.role.read': '查看角色',
  'identity.role.manage': '创建、修改、删除角色',
  'identity.session.revoke': '强制下线会话',
  'identity.audit.read': '查看审计日志',
  'identity.role.preview': '以某角色视角查看（只读预览）',
  // platform：平台方（总后台）
  'platform.tenant.read': '查看全部客户与套餐',
  'platform.tenant.manage': '开通、停用客户，调整套餐',
  'platform.billing.read': '查看账单与用量',
  // agent：代理商
  'agent.customer.manage': '在配额内自建客户与项目',
  // project：项目
  'project.project.read': '查看项目',
  'project.project.create': '创建项目',
  'project.project.update': '修改项目',
  'project.project.archive': '归档项目',
  'project.project.delete': '删除项目',
  'project.language.read': '查看项目语言设置',
  'project.language.update': '增删语种、改默认语种、回退链与默认音色',
  // space：空间、点位、路线（总纲 ③）
  'space.space.read': '查看空间与底图',
  'space.space.manage': '新建、修改、排序、删除空间；上传与切换底图；地理配准',
  'space.poi.read': '查看点位与点位类型',
  'space.route.read': '查看道路与游线',
  'space.poi.create': '在底图上新建、编辑点位',
  'space.poi.delete': '删除点位',
  'space.route.manage': '绘制与编辑路网（道路、台阶、无障碍属性），挂接点位与设备位',
  // device：设备（总纲 ⑥）
  'device.unit.read': '查看设备与在线状态',
  'device.unit.activate': '激活设备与配网',
  'device.unit.reboot': '远程重启设备',
  'device.unit.screenshot': '远程截屏',
  'device.unit.revoke': '吊销设备凭据（设备立即断开）',
  'device.unit.retire': '退役设备（解绑设备位、清除终端数据）',
  'device.unit.delete': '删除设备（物理删除记录，先吊销再删）',
  'device.slot.read': '查看设备位与激活码状态',
  'device.slot.manage': '新建、修改、停用设备位，生成与作废激活码',
  'device.command.read': '查看指令与回执',
  'device.command.create': '下发调音量、亮度、刷新内容等常规指令',
  // content：媒体与资源文件（总纲 ④）
  'content.asset.read': '读取资源文件（底图、图标等）',
  'content.asset.upload': '上传资源文件与安装照片',
  'content.translation.read': '查看点位多语言内容与修订历史',
  'content.translation.edit': '编辑点位多语言内容',
  'content.translation.import': '导入介绍表、撤销导入',
  'content.translation.review': '审核通过、锁定 / 解锁多语言内容',
  'content.translation.machine': '发起机器翻译草稿',
  'content.glossary.manage': '维护术语表（不译、固定译法、禁用写法）',
  'content.voice.read': '试听讲解音频、查看生成记录与额度',
  'content.voice.generate': '发起语音生成、逐条重生成、锁定音频',
  'content.voice.lexicon': '维护读音词典',
  'content.voice.provider': '配置语音提供方与密钥（需二次验证）',
  'content.knowledge.read': '查看知识库、使用问答试验台',
  'content.knowledge.manage': '编辑 FAQ、上传文档、同步点位内容到知识库',
  // media：媒体库（图片、视频、音频）
  'media.asset.read': '查看媒体库与引用处',
  'media.asset.upload': '上传媒体、替换文件、关联到点位',
  'media.asset.manage': '修改媒体标题与标签、删除未被引用的媒体',
  // release：发布（总纲 ⑦）
  'release.version.read': '查看发布记录',
  'release.version.submit': '提交发布申请',
  'release.version.publish': '审批并发布（生成不可变版本快照）',
  'release.rollout.read': '查看下发进度与每台设备的同步状态',
  'release.rollout.manage': '下发版本到设备、暂停 / 继续 / 重试下发、管理设备组',
  'release.rollout.rollback': '一键回滚到上一版',
  'release.customize.edit': '编辑终端外观定制草稿（主题、布局、模块、屏保、计划）',
  'release.notice.read': '查看项目公告',
  'release.notice.manage': '新建、修改、删除项目公告',
  // insight：数据统计（终端匿名互动汇总）
  'insight.stats.read': '查看数据统计（使用次数、热门点位、设备位对比）',
  'insight.stats.export': '导出数据统计 CSV',
  // ai：实时语音翻译（多语言与语音 §6、§8.5；对象级覆盖到 voice 功能包）
  'ai.livetranslate.use': '使用实时翻译测试台，浏览与试听常用短语库',
  'ai.livetranslate.configure': '配置实时翻译：维护常用短语库、生成短语音频、选择翻译提供方',
  // assist：现场求助（docs/现场求助与通话.md）。属于基础包：求助是安全功能，不随套餐关掉
  'assist.request.handle': '接收现场求助告警，接单、回文字、标为已解决或误报，查看求助记录',
  'assist.settings.manage': '设置项目的景区救援电话与求助通知接收人',
  // ops：运维（总纲 ⑧）
  'ops.alert.read': '查看告警',
  'ops.ticket.manage': '处理工单',
} as const satisfies Record<string, string>

export type Permission = keyof typeof permissionCatalog

export const PERMISSIONS = Object.keys(permissionCatalog) as Permission[]

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && Object.hasOwn(permissionCatalog, value)
}

/**
 * 套餐功能包（第 1 道闸，租户级）。租户没开通的功能包，其下模块的权限点一律无效：
 * 菜单不显示、接口返回 FEATURE_NOT_ENABLED。core 是所有租户都有的基础包。
 */
export const featureCatalog = {
  core: '基础：组织成员、项目、空间、设备、资源文件',
  release: '发布与审核',
  ops: '运维：告警与工单',
  ai: 'AI 向导员',
  voice: '多语言语音：讲解音频生成、实时语音翻译',
  scene3d: '3D 场景',
  openapi: '开放平台',
  agent: '代理商体系',
  platform: '平台管理（仅平台方）',
} as const satisfies Record<string, string>

export type Feature = keyof typeof featureCatalog

export const FEATURES = Object.keys(featureCatalog) as Feature[]

export function isFeature(value: unknown): value is Feature {
  return typeof value === 'string' && Object.hasOwn(featureCatalog, value)
}

/** 权限点模块 → 所属功能包。新模块必须在这里登记，契约测试检查。 */
export const moduleFeature: Record<string, Feature> = {
  identity: 'core',
  project: 'core',
  space: 'core',
  device: 'core',
  content: 'core',
  media: 'core',
  assist: 'core',
  ai: 'ai',
  release: 'release',
  insight: 'core',
  ops: 'ops',
  agent: 'agent',
  platform: 'platform',
}

/**
 * 对象级覆盖（先于模块级）：权限点前两段 → 功能包。语音合成与实时翻译要能单独开通（多语言与语音 §2.8）。
 * 契约测试检查覆盖表里的键都是已登记权限点的前缀。
 */
export const objectFeature: Record<string, Feature> = {
  'content.voice': 'voice',
  'ai.livetranslate': 'voice',
}

/** 数据范围（第 3 道闸，人级）：全部 / 指定项目 / 指定区域 / 仅自己创建的。 */
export const DATA_SCOPE_KINDS = ['all', 'projects', 'regions', 'own'] as const
export type DataScopeKind = (typeof DATA_SCOPE_KINDS)[number]

/** 权限点所属模块（第一段），用于菜单分组与套餐功能包判断。 */
export function permissionModule(permission: Permission): string {
  return permission.slice(0, permission.indexOf('.'))
}

/** 权限点所属功能包；模块未登记时返回 undefined（契约测试会拦下）。 */
export function permissionFeature(permission: Permission): Feature | undefined {
  const object = permission.slice(0, permission.lastIndexOf('.'))
  return objectFeature[object] ?? moduleFeature[permissionModule(permission)]
}

/** 只保留租户已开通功能包下的权限点。core 恒开通。 */
export function filterByFeatures(
  permissions: Iterable<Permission>,
  features: Iterable<Feature>,
): Permission[] {
  const enabled = new Set<Feature>(['core', ...features])
  return [...permissions].filter((p) => {
    const feature = permissionFeature(p)
    return feature !== undefined && enabled.has(feature)
  })
}
