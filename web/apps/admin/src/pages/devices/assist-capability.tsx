import { type AssistTier, type DeviceCapabilities, deviceAssistLabel } from '@zhijing/contract'
import { icon } from '@zhijing/ui'
import { LifeBuoy, Phone, Video } from 'lucide-react'

const CAMERA: Record<DeviceCapabilities['camera'], string> = {
  none: '无',
  builtin: '内置',
  external: '外接',
  uvc: '外接（UVC 兼容）',
}
const MIC: Record<DeviceCapabilities['microphone'], string> = {
  none: '无',
  builtin: '内置',
  usb: 'USB',
}

/** 设备列表与详情里的求助能力：视频 / 语音 / 仅求助（图标 + 文字，不只靠颜色） */
export function AssistCapability({ tier }: { tier: AssistTier | null | undefined }) {
  const label = deviceAssistLabel(tier)
  const Icon = label === '视频' ? Video : label === '语音' ? Phone : LifeBuoy
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap"
      data-testid="assist-capability"
    >
      <Icon {...icon} aria-hidden className="text-text-muted" />
      {label}
    </span>
  )
}

/** 详情里的一行说明：摄像头、麦克风、扬声器与板卡；旧终端没上报能力时如实说明 */
export function capabilityDetail(c: DeviceCapabilities | null): string {
  if (!c) return '终端没上报设备能力（旧版本），按仅求助处理'
  const parts = [
    `摄像头 ${CAMERA[c.camera]}${c.cameraCount > 1 ? ` ×${c.cameraCount}` : ''}`,
    `麦克风 ${MIC[c.microphone]}`,
    `扬声器 ${c.speaker ? '有' : '无'}`,
    `板卡 ${c.board.name ?? c.board.soc ?? '未识别'}`,
  ]
  return parts.join(' · ')
}
