import type { IncomingMessage } from 'node:http'
import { uuidv7 } from '@zhijing/core'

export const TRACE_HEADER = 'x-trace-id'

const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/
const TRACE_ID = /^[A-Za-z0-9-]{8,64}$/

/**
 * 每个请求的 trace_id：优先沿用上游的 W3C traceparent，其次 x-trace-id / x-request-id，
 * 都没有就新生成（UUIDv7 去掉连字符 = 32 位十六进制，与 OpenTelemetry trace-id 同格式，M1 接入采集时无需转换）。
 */
export function resolveTraceId(request: IncomingMessage): string {
  const traceparent = request.headers.traceparent
  if (typeof traceparent === 'string') {
    const match = TRACEPARENT.exec(traceparent)
    if (match?.[1]) return match[1]
  }
  for (const name of [TRACE_HEADER, 'x-request-id']) {
    const value = request.headers[name]
    if (typeof value === 'string' && TRACE_ID.test(value)) return value
  }
  return uuidv7().replaceAll('-', '')
}
