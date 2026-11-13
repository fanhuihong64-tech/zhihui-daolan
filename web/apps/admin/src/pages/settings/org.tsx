import { featureCatalog } from '@zhijing/contract'
import { Tag } from '@zhijing/ui'
import type { ReactNode } from 'react'
import { useAiStatus } from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { LoadError } from '../states.tsx'
import { NoAccess, SettingsPage } from './settings-page.tsx'

const KIND: Record<string, string> = { platform: '平台方', agent: '代理商', customer: '客户' }

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 py-3 tablet:grid-cols-4 tablet:gap-4">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd className="text-body text-text-primary tablet:col-span-3">{children}</dd>
    </div>
  )
}

/** AI 底层框架：只读状态条（系统总开关 + 本单位开关 + 已注册提供者数量） */
function AiStatusStrip() {
  const status = useAiStatus()
  const s = status.data
  return (
    <section
      aria-label="AI 框架"
      className="rounded-card border border-line-hairline bg-surface-card"
    >
      <div className="flex flex-col gap-2 px-4 py-4 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-4 tablet:px-6">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <h2 className="text-body-large font-medium text-text-primary">AI 框架</h2>
          {s ? (
            s.enabled ? (
              <span className="text-body text-text-primary">
                已启用 · 提供者{' '}
                <span className="font-mono tabular-nums text-accent-primary">
                  {s.providerCount}
                </span>{' '}
                个
              </span>
            ) : (
              <span className="text-body text-text-secondary">未启用</span>
            )
          ) : (
            <span className="text-body text-text-muted">
              {status.isError ? '读取失败' : '读取中'}
            </span>
          )}
        </div>
        {s && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-small text-text-muted">
            <span>系统总开关：{s.systemEnabled ? '已开启' : '已关闭'}</span>
            <span>本单位：{s.tenantEnabled ? '已开通' : '未开通'}</span>
            {s.enabled && s.providerCount === 0 && <span>还没有注册提供者</span>}
          </div>
        )}
      </div>
      {status.isError && (
        <div className="px-4 pb-4 tablet:px-6">
          <LoadError error={status.error} onRetry={() => void status.refetch()} />
        </div>
      )}
    </section>
  )
}

/** 单位信息：只读（修改单位信息随平台管理上线） */
export function SettingsOrg() {
  const session = useSession()
  return (
    <SettingsPage tab="org" title="单位信息" description="本单位的名称、类型与已开通的功能包">
      {can(session, 'identity.organization.read') ? (
        <div className="flex flex-col gap-4">
          <dl className="divide-y divide-line-hairline rounded-card border border-line-hairline bg-surface-card px-4 tablet:px-6">
            <Row label="单位名称">{session.tenant.name}</Row>
            <Row label="类型">{KIND[session.tenant.kind] ?? '—'}</Row>
            <Row label="已开通功能包">
              <span className="flex flex-wrap gap-2">
                <Tag>{featureCatalog.core.split('：')[0]}</Tag>
                {session.features
                  .filter((f) => f !== 'core')
                  .map((f) => (
                    <Tag key={f}>{featureCatalog[f].split('：')[0]}</Tag>
                  ))}
              </span>
            </Row>
            <Row label="我的角色">{session.role.name}</Row>
          </dl>
          <AiStatusStrip />
        </div>
      ) : (
        <NoAccess />
      )}
    </SettingsPage>
  )
}
