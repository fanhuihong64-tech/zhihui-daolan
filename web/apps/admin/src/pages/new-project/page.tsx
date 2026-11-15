import { Link } from '@tanstack/react-router'
import { useSession } from '../../auth/session.tsx'
import { EmptySlot, objButtonAttrs } from '../../objects/components.tsx'
import { Page, RequirePermission } from '../page.tsx'
import { NewProjectWizard } from './wizard.tsx'
import './wizard.css'

/**
 * 新建项目向导：没有创建权限的账号落到现有的无权限页；
 * 平台总控层（会话租户是平台）不在这里建项目，给一句话 + 去客户与项目。
 */
export function NewProjectPage() {
  const session = useSession()
  const platform = session.tenant.kind === 'platform'
  return (
    <Page title="新建项目">
      {platform ? (
        <EmptySlot title="项目">
          <span>平台总控里不建项目</span>
          <Link {...objButtonAttrs('secondary', undefined, 'sm')} to="/platform/customers">
            去客户与项目
          </Link>
        </EmptySlot>
      ) : (
        <RequirePermission permission="project.project.create">
          <NewProjectWizard />
        </RequirePermission>
      )}
    </Page>
  )
}
