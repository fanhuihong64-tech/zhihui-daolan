import { useQueryClient } from '@tanstack/react-query'
import { Dialog, Field, Input } from '@zhijing/ui'
import { type FormEvent, useCallback, useRef, useState } from 'react'
import { authApi, toFacingError } from '../api/auth-client.ts'
import { ObjButton } from '../objects/components.tsx'
import { sessionKey, useSession } from './session.tsx'

/**
 * 敏感操作的二次验证（step-up）。调用 run(fn)：fn 返回 STEP_UP_REQUIRED 时弹出验证框，
 * 验证通过后自动重试一次。开了双因素的账号用动态验证码，否则用密码。
 */
export function useStepUp(reason = '这项操作会改变成员的权限') {
  const session = useSession()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const pending = useRef<{ resolve: () => void; reject: (e: unknown) => void } | null>(null)

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (error) {
      if (toFacingError(error).key !== 'STEP_UP_REQUIRED') throw error
      await new Promise<void>((resolve, reject) => {
        pending.current = { resolve, reject }
        setOpen(true)
      })
      return fn()
    }
  }, [])

  const dialog = (
    <StepUpDialog
      open={open}
      useCode={session.user.twoFactorEnabled}
      reason={reason}
      onCancel={() => {
        setOpen(false)
        pending.current?.reject(new Error('已取消二次验证'))
        pending.current = null
      }}
      onVerified={() => {
        setOpen(false)
        void client.invalidateQueries({ queryKey: sessionKey })
        pending.current?.resolve()
        pending.current = null
      }}
    />
  )
  return { run, dialog }
}

function StepUpDialog({
  open,
  useCode,
  reason,
  onCancel,
  onVerified,
}: {
  open: boolean
  useCode: boolean
  reason: string
  onCancel: () => void
  onVerified: () => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    await verify()
  }

  async function verify() {
    setBusy(true)
    setError(null)
    try {
      await authApi.stepUp(useCode ? { code: value } : { password: value })
      setValue('')
      onVerified()
    } catch (e) {
      const err = toFacingError(e)
      setError(`${err.reason}。${err.action}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onCancel()}
      title="确认是你本人"
      description={`${reason}，10 分钟内不再重复询问`}
      footer={
        <>
          <ObjButton variant="secondary" onPress={onCancel}>
            取消
          </ObjButton>
          <ObjButton variant="primary" loading={busy} onPress={() => void verify()}>
            验证并继续
          </ObjButton>
        </>
      }
    >
      <form id="zj-step-up" onSubmit={submit} className="flex flex-col gap-3">
        <Field label={useCode ? '动态验证码' : '登录密码'} error={error ?? undefined}>
          <Input
            type={useCode ? 'text' : 'password'}
            inputMode={useCode ? 'numeric' : undefined}
            autoComplete={useCode ? 'one-time-code' : 'current-password'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          />
        </Field>
      </form>
    </Dialog>
  )
}
