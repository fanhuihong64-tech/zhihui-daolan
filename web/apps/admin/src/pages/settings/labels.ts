import type { AuditEvent, DataScope, Member } from '@zhijing/contract'

export const AUDIT_LABELS: Record<AuditEvent['action'], string> = {
  'auth.login.succeeded': '登录',
  'auth.login.failed': '登录失败',
  'auth.login.locked': '账号锁定',
  'auth.logout': '退出登录',
  'auth.tenant.switched': '切换单位',
  'auth.password.reset_requested': '申请重设密码',
  'auth.password.reset': '重设密码',
  'auth.two_factor.enabled': '开启双因素',
  'auth.two_factor.disabled': '关闭双因素',
  'auth.two_factor.failed': '动态验证码错误',
  'auth.step_up.succeeded': '二次验证',
  'auth.preview.started': '开始角色视角预览',
  'auth.preview.stopped': '结束角色视角预览',
  'member.invited': '邀请成员',
  'member.role_changed': '修改成员角色',
  'member.disabled': '停用成员',
  'role.created': '新建角色',
  'role.updated': '修改角色',
  'device.slot.created': '新建设备位',
  'device.slot.updated': '修改设备位',
  'device.slot.retired': '停用设备位',
  'device.activation_code.issued': '生成激活码',
  'device.activation_code.voided': '作废激活码',
  'device.activated': '激活设备',
  'device.revoked': '吊销设备凭据',
  'device.retired': '退役设备',
  'device.command.created': '下发设备指令',
  'device.command.cancelled': '取消设备指令',
  'space.created': '新建空间',
  'space.updated': '修改空间',
  'space.moved': '移动空间',
  'space.deleted': '删除空间',
  'space.georef_set': '地理配准',
  'space.basemap_uploaded': '上传底图',
  'space.basemap_activated': '切换底图版本',
  'poi.created': '新建点位',
  'poi.updated': '修改点位',
  'poi.deleted': '删除点位',
  'poi.restored': '恢复点位',
  'poi.icon.uploaded': '换点位图标',
  'poi.icon.removed': '恢复内置图标',
  'route.network_saved': '保存路网',
  'project.languages_updated': '修改项目语种',
  'content.text_saved': '编辑多语言内容',
  'content.status_changed': '修改内容审核状态',
  'content.import_applied': '导入介绍表',
  'content.import_undone': '撤销介绍表导入',
  'voice.provider_configured': '配置语音提供方',
  'voice.provider_selected': '切换语音提供方',
  'media.uploaded': '上传媒体',
  'media.replaced': '替换媒体文件',
  'media.deleted': '删除媒体',
  'knowledge.entry_created': '新建知识条目',
  'knowledge.entry_updated': '修改知识条目',
  'knowledge.entry_deleted': '删除知识条目',
  'knowledge.document_uploaded': '上传知识文档',
  'knowledge.synced': '同步点位内容到知识库',
  'phrasebook.category_saved': '保存短语分类',
  'phrasebook.category_deleted': '删除短语分类',
  'phrasebook.phrase_saved': '保存常用短语',
  'phrasebook.phrase_deleted': '删除常用短语',
  'phrasebook.presets_imported': '导入预置常用短语',
  'phrasebook.audio_requested': '生成短语音频',
  'translate.provider_configured': '配置语音翻译提供方',
  'translate.provider_removed': '移除语音翻译提供方',
  'release.version.created': '发布版本',
  'release.customize.saved': '保存终端外观草稿',
  'release.customize.published': '发布终端外观',
  'release.customize.discarded': '放弃终端外观草稿',
  'release.rollout.created': '下发版本',
  'release.rollout.rollback': '回滚版本',
  'release.rollout.paused': '暂停下发',
  'release.rollout.resumed': '继续下发',
  'release.rollout.cancelled': '取消下发',
  'release.rollout.retried': '重试下发',
  'release.notice.created': '新建公告',
  'release.notice.updated': '修改公告',
  'release.notice.deleted': '删除公告',
  'release.schedule.created': '约定定时发布',
  'release.schedule.updated': '修改定时发布',
  'release.schedule.cancelled': '取消定时发布',
  'release.schedule.executed': '定时发布已执行',
  'release.schedule.failed': '定时发布失败',
  'insight.exported': '导出数据统计',
  'auth.tenant.entered': '以平台身份进入客户单位',
  'platform.customer.created': '开通客户',
  'platform.device_type.saved': '保存设备类型',
  'platform.naming.saved': '修改设备命名规则',
}

export const SCOPE_LABELS: Record<DataScope['kind'], string> = {
  all: '全部项目',
  projects: '指定项目',
  regions: '指定区域',
  own: '仅自己创建的',
}

export function scopeLabel(scope: DataScope): string {
  if (scope.kind === 'projects') return `指定项目 ${scope.projectIds.length} 个`
  if (scope.kind === 'regions') return `指定区域 ${scope.regions.length} 个`
  return SCOPE_LABELS[scope.kind]
}

export const MEMBER_STATUS: Record<Member['status'], string> = {
  active: '正常',
  invited: '已邀请',
  disabled: '已停用',
}

const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** 时间统一按北京时间、24 小时制、两位数显示 */
export function formatTime(iso: string | null): string {
  if (!iso) return '—'
  return dateTime.format(new Date(iso)).replaceAll('/', '-')
}
