import { Checkbox } from '@zhijing/ui'
import { useProjects } from '../../api/queries.ts'
import { useSession } from '../../auth/session.tsx'
import { Slot } from '../../objects/components.tsx'

/** 勾选区：一个凹槽，里面一行一个项目；勾中的行由 Checkbox 自己给出记号。 */
export function ProjectScopePicker({
  selected,
  onToggle,
}: {
  selected: readonly string[]
  onToggle: (projectId: string, checked: boolean) => void
}) {
  const session = useSession()
  const projects = useProjects()
  const list = session.access?.projects ?? projects.data ?? []
  return (
    <div className="flex flex-col gap-2">
      <span className="text-small font-medium text-text-primary">数据范围 · 指定项目</span>
      <Slot id="member-project-scope" className="zj-scope" filled={selected.length > 0}>
        {list.length === 0 ? (
          <span className="px-2 py-1 text-small text-text-muted">这个单位还没有项目</span>
        ) : (
          <div className="zj-scope__list">
            {list.map((p) => (
              <Checkbox
                key={p.id}
                label={p.name}
                checked={selected.includes(p.id)}
                onCheckedChange={(checked) => onToggle(p.id, checked === true)}
              />
            ))}
          </div>
        )}
      </Slot>
    </div>
  )
}
