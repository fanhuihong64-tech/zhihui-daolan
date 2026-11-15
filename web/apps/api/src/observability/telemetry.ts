/**
 * OpenTelemetry 追踪（默认关闭）。用法：node --import ./dist/observability/instrument.js dist/server.js
 * 必须在业务模块加载前执行，才能给 http、pg、redis 打桩；pg-boss 自带 OTel 埋点，注册全局 TracerProvider 后自动产出任务 span。
 *
 * 环境变量（OpenTelemetry 标准名）：
 * - OTEL_TRACES_EXPORTER：none（默认）| console | otlp
 * - OTEL_EXPORTER_OTLP_ENDPOINT / OTEL_EXPORTER_OTLP_TRACES_ENDPOINT：otlp 时的采集端（HTTP/protobuf，默认 http://localhost:4318）
 * - OTEL_SERVICE_NAME：服务名，默认 zhijing-api
 * - OTEL_TRACES_SAMPLER_ARG：采样率 0–1，默认 1（父级已采样则跟随父级）
 */
import { register } from 'node:module'
import { context, propagation, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import {
  CompositePropagator,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
} from '@opentelemetry/core'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { registerInstrumentations } from '@opentelemetry/instrumentation'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg'
import { RedisInstrumentation } from '@opentelemetry/instrumentation-redis'
import { resourceFromAttributes } from '@opentelemetry/resources'
import {
  BatchSpanProcessor,
  ConsoleSpanExporter,
  ParentBasedSampler,
  type SpanExporter,
  TraceIdRatioBasedSampler,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
import { defaultServiceVersion } from '../config.js'

export type TracesExporter = 'none' | 'console' | 'otlp'

export function tracesExporter(env: NodeJS.ProcessEnv = process.env): TracesExporter {
  const value = (env.OTEL_TRACES_EXPORTER ?? 'none').trim().toLowerCase()
  if (value === 'console' || value === 'otlp') return value
  if (value !== 'none' && value !== '')
    throw new Error(`OTEL_TRACES_EXPORTER 只能是 none | console | otlp：${value}`)
  return 'none'
}

/** 启动追踪；返回关闭函数（进程退出前把缓冲的 span 发完）。exporter=none 时什么都不做。 */
export function startTelemetry(env: NodeJS.ProcessEnv = process.env): (() => Promise<void>) | null {
  const kind = tracesExporter(env)
  if (kind === 'none') return null

  // ESM 模块打桩：import-in-the-middle 的加载钩子
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url)

  const exporter: SpanExporter =
    kind === 'console' ? new ConsoleSpanExporter() : new OTLPTraceExporter()
  const ratio = Number.parseFloat(env.OTEL_TRACES_SAMPLER_ARG ?? '1')
  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      'service.name': env.OTEL_SERVICE_NAME || 'zhijing-api',
      'service.version': env.APP_VERSION ?? defaultServiceVersion(),
      'deployment.environment.name': env.DEPLOY_MODE ?? 'saas',
    }),
    sampler: new ParentBasedSampler({
      root: new TraceIdRatioBasedSampler(
        Number.isFinite(ratio) ? Math.min(Math.max(ratio, 0), 1) : 1,
      ),
    }),
    spanProcessors: [new BatchSpanProcessor({ exporter })],
  })
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  propagation.setGlobalPropagator(
    new CompositePropagator({
      propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
    }),
  )
  trace.setGlobalTracerProvider(provider)
  registerInstrumentations({
    tracerProvider: provider,
    instrumentations: [
      new HttpInstrumentation({
        // 探针与指标抓取不产生 span
        ignoreIncomingRequestHook: (request) =>
          ['/healthz', '/readyz', '/metrics'].includes((request.url ?? '').split('?')[0] ?? ''),
      }),
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
      new RedisInstrumentation(),
    ],
  })
  return () => provider.shutdown()
}
