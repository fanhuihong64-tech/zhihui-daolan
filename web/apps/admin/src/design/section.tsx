import { cx } from '@zhijing/ui'
import type { ReactNode } from 'react'

export interface SectionProps {
  id: string
  title: string
  description?: ReactNode
  children: ReactNode
}

/** 预览页的一节：标题 + 一句说明 + 内容。标题用 scroll-mt 让锚点跳转不被顶栏挡住 */
export function Section({ id, title, description, children }: SectionProps) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24 flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-title font-medium text-text-primary">
          {title}
        </h2>
        {description && <p className="text-body text-text-secondary">{description}</p>}
      </div>
      {children}
    </section>
  )
}

/** 样张卡片：卡片底 + 细线；label 是左上角的弱文字说明 */
export function Specimen({
  label,
  children,
  className,
}: {
  label?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cx(
        'flex min-w-0 flex-col gap-4 rounded-card border border-line-hairline bg-surface-card p-4 shadow-sm tablet:p-6',
        className,
      )}
    >
      {label && <p className="text-small text-text-muted">{label}</p>}
      {children}
    </div>
  )
}

/** 等宽元信息（token 名、数值） */
export function Meta({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('font-mono text-caption text-text-muted', className)}>{children}</span>
}
