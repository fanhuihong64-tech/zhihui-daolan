import type { PaletteAction } from '../registry.ts'
import { contentActions } from './content.ts'
import { deviceActions } from './device.ts'
import { platformActions } from './platform.ts'
import { projectActions } from './project.ts'
import { releaseActions } from './release.ts'
import { settingsActions } from './settings.ts'
import { spaceActions } from './space.ts'

/**
 * 搜索框能做的事：各页面自己声明，这里只做汇总。
 * 顺序决定空输入时常用动作的先后；权限过滤在面板里做。
 */
export const ACTIONS: readonly PaletteAction[] = [
  ...projectActions,
  ...spaceActions,
  ...contentActions,
  ...deviceActions,
  ...releaseActions,
  ...settingsActions,
  ...platformActions,
]
