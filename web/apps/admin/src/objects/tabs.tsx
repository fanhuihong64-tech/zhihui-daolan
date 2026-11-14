import { Choice } from './components.tsx'

/**
 * 一排选中件：只切视图（页签、指标、状态筛选），不执行动作。
 * 选中留朱砂；计数用等宽字，不做发光胶囊。
 */
export function ObjectTabs<T extends string>({
  label,
  items,
  value,
  onValueChange,
}: {
  label: string
  items: ReadonlyArray<{ value: T; label: string; count?: number }>
  value: T
  onValueChange: (value: T) => void
}) {
  return (
    <div className="zj-tabs" role="tablist" aria-label={label}>
      {items.map((item) => (
        <Choice
          key={item.value}
          role="tab"
          selected={value === item.value}
          onSelect={() => onValueChange(item.value)}
        >
          {item.label}
          {item.count !== undefined && <span className="zj-choice__count">{item.count}</span>}
        </Choice>
      ))}
    </div>
  )
}
