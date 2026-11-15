import type { Session } from '@zhijing/contract'
import { toFacingError } from '../api/auth-client.ts'
import { levelTarget, projectHome } from './access.ts'

/**
 * 进入项目 / 返回系统的流程（不依赖 React，便于单测）：
 * - 成功：用服务端返回的 Session 整体替换本地会话，再跳到目标层首页；
 * - 失败：按错误目录给出「原因 + 下一步」，不显示错误码。
 *   PROJECT_ACCESS_DENIED（项目已不在数据范围）→ 提示后刷新会话；
 *   SYSTEM_ACCESS_DENIED（账号没有系统层）→ 直接回项目。
 */

export interface EnterProjectDeps {
  enterProject: (projectId: string) => Promise<Session>
  apply: (session: Session) => void | Promise<void>
  refresh: () => void | Promise<void>
  notify: (message: { title: string; description: string }) => void
  go: (target: { to: string; search?: Record<string, string> }) => void
}

export interface EnterSystemDeps {
  enterSystem: () => Promise<Session>
  apply: (session: Session) => void | Promise<void>
  notify: (message: { title: string; description: string }) => void
  go: (target: { to: string; search?: Record<string, string> }) => void
  /** 当前会话：SYSTEM_ACCESS_DENIED 时用它找到该回的项目 */
  session: Session
}

export type SwitchOutcome = 'entered' | 'denied' | 'failed'

function facing(error: unknown): string {
  const e = toFacingError(error)
  return `${e.reason}。${e.action}`
}

export async function enterProjectFlow(
  projectId: string,
  deps: EnterProjectDeps,
): Promise<SwitchOutcome> {
  try {
    const session = await deps.enterProject(projectId)
    await deps.apply(session)
    deps.go(projectHome(projectId))
    return 'entered'
  } catch (error) {
    const key = toFacingError(error).key
    deps.notify({ title: '没能进入这个项目', description: facing(error) })
    if (key === 'PROJECT_ACCESS_DENIED') {
      await deps.refresh()
      return 'denied'
    }
    return 'failed'
  }
}

export async function enterSystemFlow(deps: EnterSystemDeps): Promise<SwitchOutcome> {
  try {
    const session = await deps.enterSystem()
    await deps.apply(session)
    const target = levelTarget(session)
    deps.go(target.kind === 'empty' ? { to: '/' } : { to: target.to, search: target.search })
    return 'entered'
  } catch (error) {
    const key = toFacingError(error).key
    deps.notify({ title: '没能返回系统', description: facing(error) })
    if (key === 'SYSTEM_ACCESS_DENIED') {
      const target = levelTarget(deps.session)
      // 项目管理员误触「返回系统」时回到自己的项目；实在没有项目就回根页由外壳给空状态
      deps.go(target.kind === 'project' ? { to: target.to, search: target.search } : { to: '/' })
      return 'denied'
    }
    return 'failed'
  }
}
