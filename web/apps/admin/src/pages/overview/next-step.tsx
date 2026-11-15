import { Link } from '@tanstack/react-router'
import type { ProjectProgress } from '@zhijing/contract'
import { ArrowRight } from 'lucide-react'
import { objButtonAttrs, StepDot } from '../../objects/components.tsx'
import { deriveNextSteps, nextStepOf, targetOfStep } from './start-steps.ts'
import '../new-project/wizard.css'

const glyph = { size: 16, strokeWidth: 1.75 } as const

/**
 * 项目首页的「下一步」：按真实完成度只亮第一件没做的事——一块重点卡 + 一个主按钮，
 * 其余步骤只留一排 StepDot 记号（平的、小的），不写「已完成 x/6」这种文字。
 * 全部做完整块收起：页面是用来干活的，没有下一件事时不留一句客套话。
 */
export function NextStep({ progress }: { progress: ProjectProgress }) {
  const next = nextStepOf(progress)
  if (!next) return null
  const steps = deriveNextSteps(progress)
  const target = targetOfStep(next.key, progress)
  return (
    <section className="zj-next" aria-label="下一步">
      <ol className="zj-next__track">
        {steps.map((step) => (
          <li key={step.key} className="zj-next__mark" data-key={step.key}>
            <StepDot status={step.done ? 'done' : step.key === next.key ? 'current' : 'todo'} />
            <span className="sr-only">
              {step.title}
              {step.done ? '：已完成' : step.key === next.key ? '：下一步' : '：还没到'}
            </span>
          </li>
        ))}
      </ol>
      <div className="zj-next__body">
        <p className="zj-next__headline">{next.headline}</p>
        <Link
          {...objButtonAttrs('primary')}
          to={target.to as never}
          search={target.search as never}
        >
          {next.title}
          <ArrowRight {...glyph} aria-hidden />
        </Link>
      </div>
    </section>
  )
}
