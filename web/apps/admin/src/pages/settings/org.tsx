import { featureCatalog } from '@zhijing/contract'
import { Tag } from '@zhijing/ui'
import type { ReactNode } from 'react'
import { can, useSession } from '../../auth/session.tsx'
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

/** 单位信息：只读（修改单位信息随平台管理上线） */
export function SettingsOrg() {
  const session = useSession()
  return (
    <SettingsPage tab="org" title="单位信息" description="本单位的名称、类型与已开通的功能包">
      {can(session, 'identity.organization.read') ? (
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
      ) : (
        <NoAccess />
      )}
    </SettingsPage>
  )
}
