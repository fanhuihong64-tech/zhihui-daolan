/**
 * 追踪入口：node --import ./dist/observability/instrument.js dist/server.js
 * 默认（OTEL_TRACES_EXPORTER 未设或为 none）什么都不做；见 telemetry.ts。
 */
import { startTelemetry } from './telemetry.js'

const shutdown = startTelemetry()
if (shutdown) {
  const flush = () => void shutdown().catch(() => {})
  process.once('SIGTERM', flush)
  process.once('SIGINT', flush)
  process.once('beforeExit', flush)
}
