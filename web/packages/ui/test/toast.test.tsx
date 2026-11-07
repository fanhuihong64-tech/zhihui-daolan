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
})
