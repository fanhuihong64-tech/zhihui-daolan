import { Link } from '@tanstack/react-router'
import { buttonClass, Status } from '@zhijing/ui'
import { usePlatformSystem } from '../../api/queries.ts'
import { formatMoment, platformVersionLabel } from '../format.ts'
import { Page } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { BrainPanel } from './brain-panel.tsx'
import { Panel, Row } from './shared.tsx'

/** 平台总控 · 系统：版本、语音服务、存储与备份；操作日志在「账号与权限」的审计日志里 */
export function PlatformSystemPage() {
  const system = usePlatformSystem()
  const s = system.data
  return (
    <Page
      title="系统"
      description={s ? `检查于 ${formatMoment(s.checkedAt)}` : '—'}
      actions={
        <Link to="/settings/audit" className={buttonClass('secondary', 'sm')}>
          操作日志
        </Link>
      }
    >
      {system.error ? (
        <LoadError error={system.error} onRetry={() => void system.refetch()} />
      ) : !s ? (
        <RowsSkeleton rows={6} />
      ) : (
        <div className="grid grid-cols-1 gap-4 tablet:gap-6 desktop:grid-cols-2">
          <Panel title="版本">
            <div className="flex flex-col pb-2">
              <Row label="知径后台">
                <span className="font-mono" title={s.version}>
                  {platformVersionLabel(s.version)}
                </span>
              </Row>
              <Row label="运行环境">
                <span className="font-mono">Node {s.nodeVersion.replace(/^v/, '')}</span>
              </Row>
              <Row label="数据库">
                <span className="font-mono">PostgreSQL {s.database.version.split(' ')[0]}</span>
              </Row>
              <Row label="数据库迁移">
                <span className="font-mono">
                  {s.database.migrations
                    ? `${s.database.migrations} 条 · ${s.database.latest}`
                    : '—'}
                </span>
              </Row>
            </div>
          </Panel>
          <Panel title="服务">
            <div className="flex flex-col pb-2">
              <Row label="语音服务">
                <Status
                  kind={s.voice.reachable ? 'online' : s.voice.configured ? 'fault' : 'offline'}
                  label={s.voice.detail}
                />
              </Row>
              <Row label="文件存储">{s.storage.detail}</Row>
              <Row label="备份">
                <Status kind={s.backup.configured ? 'online' : 'warning'} label={s.backup.detail} />
              </Row>
            </div>
          </Panel>
        </div>
      )}
      <div className="mt-4 tablet:mt-6">
        <BrainPanel />
      </div>
    </Page>
  )
}
