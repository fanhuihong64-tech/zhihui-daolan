import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { cx, focusRing, icon, Popover, Tooltip, useToast } from '@zhijing/ui'
import { ArrowLeft, ChevronsUpDown, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { authApi } from '../api/auth-client.ts'
import {
  activeProjectId,
  canReturnToSystem,
  currentProjectName,
  sessionLayer,
} from '../auth/access.ts'
import { enterSystemFlow } from '../auth/access-switch.ts'
import { applySession } from '../auth/apply-session.ts'
import { useSession } from '../auth/session.tsx'
import { cardAttrs, Field, StepDot } from '../objects/components.tsx'
import { projectChoices } from './layer-switch-model.ts'
import { useCurrentProject, useSwitchProject } from './project.ts'

/**
 * 侧栏顶部的「层 + 项目」切换块（全后台只此一处）：
 * - 触发件一眼看出当前在系统层还是某个项目（终点圆点 + 名称 + 层标签）；
 * - 打开后是项目列表，点一个调 enter-project，用返回的会话整体替换并进到该项目首页；
 * - 系统账号在项目层时，同一块里多一个「返回系统」。
 * 项目多时给一个搜索槽；数据先用 access.projects（≤200），搜索再从 GET /v1/projects 补齐。
 */
export function LayerSwitch({
  rail = false,
  compact = false,
}: {
  rail?: boolean
  compact?: boolean
}) {
  const session = useSession()
  const scope = `${session.user.id}.${session.tenant.id}`
  const access = session.access
  const layer = sessionLayer(session)
  const systemLayer = layer === 'system'
  const active = activeProjectId(session)
  const name = systemLayer ? '全部项目' : (currentProjectName(session) ?? '未进入项目')
  const returnable = canReturnToSystem(session)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const client = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const switchProject = useSwitchProject(scope)
  const current = useCurrentProject(scope)

  const { searchable, items: shown } = useMemo(
    () => projectChoices(access ? access.projects : current.projects, current.projects, query),
    [access, current.projects, query],
  )

  const enterSystem = () => {
    setOpen(false)
    void enterSystemFlow({
      enterSystem: () => authApi.enterSystem(),
      apply: (next) => applySession(client, next),
      notify: ({ title, description }) => toast({ title, description, tone: 'danger' }),
      go: (target) => void navigate({ to: target.to, search: target.search } as never),
      session,
    })
  }

  const trigger = (
    <button
      type="button"
      data-testid="zj-layer-switch"
      aria-label={`切换项目，当前${systemLayer ? '系统层' : name}`}
      className={cx(focusRing, 'zj-obj-btn zj-layer__trigger', rail && 'zj-layer__trigger--rail')}
      data-variant="secondary"
      data-size="sm"
    >
      <StepDot status="current" />
      {!rail && <span className="zj-layer__name">{name}</span>}
      {!rail && <span className="zj-layer__meta">{systemLayer ? '系统' : '项目'}</span>}
      <ChevronsUpDown {...icon} aria-hidden className="shrink-0 text-text-muted" />
    </button>
  )

  const control = (
    <Popover
      trigger={trigger}
      title="切换项目"
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
      className="zj-layer__panel"
    >
      <div className="flex flex-col gap-2">
        {access?.canEnterSystem && (
          <button
            type="button"
            {...cardAttrs({ row: true, extra: 'zj-layer__row' })}
            aria-current={systemLayer ? 'true' : undefined}
            onClick={() => {
              if (systemLayer) setOpen(false)
              else enterSystem()
            }}
          >
            {returnable ? (
              <ArrowLeft {...icon} aria-hidden className="shrink-0 text-text-muted" />
            ) : (
              <StepDot status={systemLayer ? 'current' : 'todo'} />
            )}
            <span className="min-w-0 flex-1 truncate text-left">
              {returnable ? '返回系统' : '全部项目'}
            </span>
            <span className="text-caption text-text-muted">系统</span>
          </button>
        )}
        {searchable && (
          <Field
            label="搜索项目"
            icon={<Search {...icon} aria-hidden />}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {shown.length === 0 ? (
          <p className="px-1 py-2 text-small text-text-muted">
            {query.trim() ? '没有匹配的项目' : '还没有可进入的项目'}
          </p>
        ) : (
          <ul className="flex max-h-(--zj-layer-list) flex-col gap-1 overflow-y-auto">
            {shown.map((p) => {
              const on = p.id === active
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    {...cardAttrs({ row: true, extra: 'zj-layer__row' })}
                    aria-current={on ? 'true' : undefined}
                    onClick={() => {
                      setOpen(false)
                      switchProject(p.id)
                    }}
                  >
                    <StepDot status={on ? 'current' : 'todo'} />
                    <span
                      className={cx(
                        'min-w-0 flex-1 truncate text-left',
                        on && 'font-medium text-accent-primary',
                      )}
                    >
                      {p.name}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Popover>
  )

  return (
    <div className={cx('zj-layer', rail && 'zj-layer--rail', compact && 'zj-layer--compact')}>
      {control}
      {returnable &&
        !compact &&
        (rail ? (
          <Tooltip content="返回系统" side="right">
            <button
              type="button"
              aria-label="返回系统"
              data-testid="zj-return-system"
              className={cx(focusRing, 'zj-obj-btn zj-layer__back')}
              data-variant="secondary"
              data-size="sm"
              onClick={enterSystem}
            >
              <ArrowLeft {...icon} aria-hidden />
            </button>
          </Tooltip>
        ) : (
          <button
            type="button"
            data-testid="zj-return-system"
            className={cx(focusRing, 'zj-obj-btn zj-layer__back')}
            data-variant="secondary"
            data-size="sm"
            onClick={enterSystem}
          >
            <ArrowLeft {...icon} aria-hidden />
            返回系统
          </button>
        ))}
    </div>
  )
}
