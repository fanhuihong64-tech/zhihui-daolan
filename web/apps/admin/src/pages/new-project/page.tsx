import { Page, RequirePermission } from '../page.tsx'
import { NewProjectWizard } from './wizard.tsx'
import './wizard.css'

/** 新建项目向导：没有创建权限的账号直接打开时，落到现有的无权限页（RequirePermission）。 */
export function NewProjectPage() {
  return (
    <Page title="新建项目">
      <RequirePermission permission="project.project.create">
        <NewProjectWizard />
      </RequirePermission>
    </Page>
  )
}
