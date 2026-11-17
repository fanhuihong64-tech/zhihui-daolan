import { act, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Button, useToast } from '../src/index.ts'
import { renderUi } from './render.tsx'

function Trigger({ onUndo, duration }: { onUndo?: () => void; duration?: number }) {
  const { toast } = useToast()
  return (
    <Button onClick={() => toast({ title: '已删除 3 个点位', tone: 'success', onUndo, duration })}>
      删除
    </Button>
  )
}

function Twice() {
  const { toast } = useToast()
  return (
    <Button
      onClick={() => {
        toast({ title: '已移动 5 台，已下发终端' })
        toast({ title: '已移动 5 台，已下发终端' })
      }}
    >
      移动
    </Button>
  )
}

function Three() {
  const { toast } = useToast()
  return (
    <Button
      onClick={() => {
        toast({ title: '已放上 100 个点位' })
        toast({ title: '已删除「临时分类」' })
        toast({ title: '已删除「医务室」' })
      }}
    >
      连删
    </Button>
  )
}

describe('Toast', () => {
  it('以 status 播报，点"撤销"执行回调并关闭', async () => {
    const onUndo = vi.fn()
    renderUi(<Trigger onUndo={onUndo} />)
    await userEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(screen.getByRole('status')).toHaveTextContent('已删除 3 个点位')
    expect(screen.getByRole('region', { name: '通知' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '撤销' }))
    expect(onUndo).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
  })

  it('到时自动关闭', async () => {
    vi.useFakeTimers()
    renderUi(<Trigger duration={1000} />)
    act(() => screen.getByRole('button', { name: '删除' }).click())
    expect(screen.getByRole('status')).toBeInTheDocument()
    await act(async () => {
      vi.advanceTimersByTime(1100)
    })
    vi.useRealTimers()
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
  })

  it('useToast 必须在 ZjProvider 里', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Trigger />)).toThrow(/ZjProvider/)
    spy.mockRestore()
  })

  it('1.5 秒内同文案重复触发只保留一条', async () => {
    renderUi(<Twice />)
    await userEvent.click(screen.getByRole('button', { name: '移动' }))
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('已移动 5 台，已下发终端')
  })

  it('同时只留一条：新通知顶掉旧的', async () => {
    renderUi(<Three />)
    await userEvent.click(screen.getByRole('button', { name: '连删' }))
    await waitFor(() => expect(screen.getAllByRole('status')).toHaveLength(1))
    expect(screen.getByRole('status')).toHaveTextContent('已删除「医务室」')
  })

  it('过了去重窗口，同文案可以再弹一条（顶掉上一条）', async () => {
    vi.useFakeTimers()
    renderUi(<Twice />)
    act(() => screen.getByRole('button', { name: '移动' }).click())
    expect(screen.getAllByRole('status')).toHaveLength(1)
    await act(async () => {
      vi.advanceTimersByTime(1600)
    })
    act(() => screen.getByRole('button', { name: '移动' }).click())
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getAllByRole('status')).toHaveLength(1)
    vi.useRealTimers()
  })
})
