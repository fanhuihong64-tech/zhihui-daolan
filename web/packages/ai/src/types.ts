/**
 * 提供者接口：三类能力全部可选，注册时必须声明与实现一致。
 * 提供者自己把「没配置 / 不可用」表达成 not_enabled 或 error，不抛异常、不联网也要能通过测试。
 */
import type { AiCapability } from '@zhijing/contract'

export interface AiTextRequest {
  /** 系统提示（角色、输出格式约束） */
  system?: string
  prompt: string
  maxTokens?: number
  temperature?: number
}

export interface AiTextResult {
  text: string
  /** 提供者自己的模型标识，只用于排查；不写厂商地址 */
  model?: string
}

export interface AiEmbeddingRequest {
  texts: readonly string[]
}

export interface AiEmbeddingResult {
  /** 与 texts 一一对应；每篇向量维度由提供者决定 */
  vectors: readonly (readonly number[])[]
  model?: string
}

export type AiSpeechFormat = 'mp3' | 'opus' | 'pcm'

export interface AiSpeechRequest {
  text: string
  voice?: string
  format?: AiSpeechFormat
}

export interface AiSpeechResult {
  audio: Uint8Array
  format: AiSpeechFormat
  durationMs?: number
}

/** 每次调用都带：租户、可选的调用人、用于超时取消的信号。 */
export interface AiCallContext {
  tenantId: string
  userId?: string
  signal: AbortSignal
}

/**
 * 提供者返回的统一结果：
 * - ok：拿到了结果；
 * - not_enabled：提供者已注册但还没配置好（没有密钥、没启动等），调用方按「未启用」处理；
 * - error：这次调用失败，调用方可以降级到下一个提供者。
 */
export type AiProviderOutcome<T> =
  | { status: 'ok'; value: T }
  | { status: 'not_enabled' }
  | { status: 'error'; message: string }

export interface AiProvider {
  /** 注册名：小写字母开头，字母数字与连字符，2–40 位 */
  readonly id: string
  /** 界面显示的中文名 */
  readonly label: string
  /** 声明具备的能力；有声明就必须有对应方法，反之亦然 */
  readonly capabilities: readonly AiCapability[]
  generateText?(
    request: AiTextRequest,
    context: AiCallContext,
  ): Promise<AiProviderOutcome<AiTextResult>>
  embed?(
    request: AiEmbeddingRequest,
    context: AiCallContext,
  ): Promise<AiProviderOutcome<AiEmbeddingResult>>
  synthesizeSpeech?(
    request: AiSpeechRequest,
    context: AiCallContext,
  ): Promise<AiProviderOutcome<AiSpeechResult>>
}

/** 能力到请求 / 结果类型的映射，调用入口按它收窄。 */
export interface AiRequestOf {
  text: AiTextRequest
  embedding: AiEmbeddingRequest
  speech: AiSpeechRequest
}

export interface AiResultOf {
  text: AiTextResult
  embedding: AiEmbeddingResult
  speech: AiSpeechResult
}
