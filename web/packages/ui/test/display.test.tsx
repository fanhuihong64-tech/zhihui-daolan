import { screen } from '@testing-library/react'
import { Plus } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  initials,
  Kbd,
  keyLabel,
  Notice,
  Skeleton,
  SkeletonList,
  Status,
  Tag,
} from '../src/index.ts'
import { renderUi } from './render.tsx'

describe('Skeleton', () => {
  it('静态占位，对读屏隐藏；列表容器 aria-busy', () => {
    renderUi(<SkeletonList rows={2} />)
    expect(screen.getByRole('status', { name: '正在加载' })).toHaveAttribute('aria-busy', 'true')
    for (const s of screen.getAllByTestId('skeleton')) {
      expect(s).toHaveAttribute('aria-hidden', 'true')
      expect(s.className).not.toMatch(/animate-/)
    }
    renderUi(<Skeleton shape="circle" className="size-8" />)
  })
})

describe('EmptyState', () => {
  it('标题、说明与下一步按钮', () => {
    renderUi(
      <EmptyState
        title="这个项目还没有导览点位"
        description="先在平面图上放一个点位"
        action={<Button leading={<Plus aria-hidden />}>新建点位</Button>}
      />,
    )
    expect(screen.getByRole('heading', { name: '这个项目还没有导览点位' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建点位' })).toBeInTheDocument()
  })
})

describe('Avatar', () => {
  it('缩写：中文取第一个汉字，西文取前两个词的首字母', () => {
    expect(initials('示例编辑')).toBe('示')
    expect(initials('欧阳文静')).toBe('欧')
    expect(initials('开发管理员')).toBe('开')
    expect(initials('  王 小明 ')).toBe('王')
    expect(initials('3 号管理员')).toBe('号')
    expect(initials('Li Na')).toBe('LN')
    expect(initials('li na wei')).toBe('LN')
    expect(initials('zaaaki')).toBe('Z')
    expect(initials('ops.admin@zhijing.local')).toBe('OA')
    expect(initials('Émile Zola')).toBe('ÉZ')
    expect(initials(' ')).toBe('?')
    expect(initials('123')).toBe('?')
  })

  it('没有图片时显示缩写并带姓名', () => {
    renderUi(<Avatar name="实施组员" />)
    expect(screen.getByRole('img', { name: '实施组员' })).toHaveTextContent('实')
  })

  it('小号头像只放一个字', () => {
    renderUi(<Avatar name="Li Na" size="sm" />)
    expect(screen.getByRole('img', { name: 'Li Na' })).toHaveTextContent(/^L$/)
  })
})

describe('Badge / Status', () => {
  it('徽标按语气取浅底同色字', () => {
    renderUi(<Badge tone="warning">待审核</Badge>)
    expect(screen.getByText('待审核').className).toContain('bg-(--zj-badge-warning-bg)')
  })

  it('信息徽标用石青', () => {
    renderUi(<Badge tone="info">草稿</Badge>)
    expect(screen.getByText('草稿').className).toContain('--zj-badge-info-fg')
  })

  it('标签：色点 + 文字，色点对读屏隐藏', () => {
    renderUi(<Tag color="azurite">人文</Tag>)
    const tag = screen.getByText('人文')
    expect(tag).toHaveAttribute('data-tag', 'azurite')
    expect(tag.firstElementChild).toHaveAttribute('aria-hidden', 'true')
  })

  it('提示条：危险/警告是 alert，信息是 status，都带图标', () => {
    renderUi(
      <>
        <Notice tone="danger">删除后无法恢复</Notice>
        <Notice tone="info">终端会在下次同步时取到新内容</Notice>
      </>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('删除后无法恢复')
    expect(screen.getByRole('status').querySelector('svg')).not.toBeNull()
  })

  it('状态永远是图标 + 文字', () => {
    renderUi(
      <>
        <Status kind="online" />
        <Status kind="fault" label="故障 2 台" />
      </>,
    )
    expect(screen.getByText('在线').previousSibling?.nodeName).toBe('svg')
    expect(screen.getByText('故障 2 台')).toBeInTheDocument()
  })
})

describe('Kbd', () => {
  it('mod 在苹果上是 ⌘，其他系统是 Ctrl', () => {
    expect(keyLabel('mod', true)).toBe('⌘')
    expect(keyLabel('mod', false)).toBe('Ctrl')
    expect(keyLabel('k')).toBe('K')
    expect(keyLabel('esc')).toBe('Esc')
  })

  it('读屏读组合键全文', () => {
    renderUi(<Kbd keys={['shift', 'k']} />)
    expect(screen.getByText(/\+ K$/)).toHaveClass('sr-only')
  })
})
