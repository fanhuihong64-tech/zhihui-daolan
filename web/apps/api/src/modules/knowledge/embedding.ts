/**
 * 嵌入提供方抽象（多语言与语音 §4.1 的同一种思路：可插拔、未配置时降级）。
 *
 * - 未配置（默认）：返回 null，知识库只走关键词检索，向量列为空。
 * - OpenAI 兼容接口（POST {base}/embeddings）：云端服务，或本地部署的 bge-m3 等
 *   （text-embeddings-inference、Ollama、vLLM 都提供同样的接口），所以「本地 bge」不需要另写一种。
 *
 * 环境变量：EMBEDDING_BASE_URL、EMBEDDING_MODEL、EMBEDDING_API_KEY（本地服务可不填）、EMBEDDING_DIM（可选，
 * 不填按第一次返回的向量长度）。向量与模型名、维度一起存，换模型后旧向量自动不参与检索，重新入库即可。
 */

export interface EmbeddingProvider {
  /** 提供方标识，如 openai-compatible */
  readonly id: string
  readonly model: string
  /** 已知的维度；第一次调用前可能为 null */
  readonly dim: number | null
  /** 批量嵌入；返回与输入同序的向量 */
  embed(texts: readonly string[]): Promise<number[][]>
}

export interface EmbeddingInfo {
  configured: boolean
  provider: string | null
  model: string | null
  dim: number | null
}

export function embeddingInfo(provider: EmbeddingProvider | null): EmbeddingInfo {
  return provider
    ? { configured: true, provider: provider.id, model: provider.model, dim: provider.dim }
    : { configured: false, provider: null, model: null, dim: null }
}

export class OpenAiCompatibleEmbedding implements EmbeddingProvider {
  readonly id = 'openai-compatible'
  readonly model: string
  #dim: number | null
  readonly #url: string
  readonly #key: string | undefined
  readonly #timeoutMs: number
  readonly #fetch: typeof fetch

  constructor(options: {
    baseUrl: string
    model: string
    apiKey?: string | undefined
    dim?: number | null | undefined
    timeoutMs?: number
    fetch?: typeof fetch
  }) {
    this.#url = `${options.baseUrl.replace(/\/+$/, '')}/embeddings`
    this.model = options.model
    this.#key = options.apiKey
    this.#dim = options.dim ?? null
    this.#timeoutMs = options.timeoutMs ?? 15_000
    this.#fetch = options.fetch ?? fetch
  }

  get dim() {
    return this.#dim
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    if (!texts.length) return []
    const out: number[][] = []
    // 一批最多 64 条，避免超出提供方的请求体上限
    for (let i = 0; i < texts.length; i += 64) {
      const batch = texts.slice(i, i + 64)
      const res = await this.#fetch(this.#url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.#key ? { authorization: `Bearer ${this.#key}` } : {}),
        },
        body: JSON.stringify({
          model: this.model,
          input: batch,
          ...(this.#dim ? { dimensions: this.#dim } : {}),
        }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      })
      if (!res.ok) throw new Error(`嵌入接口返回 ${res.status}`)
      const json = (await res.json()) as { data?: { index: number; embedding: number[] }[] }
      const rows = [...(json.data ?? [])].sort((a, b) => a.index - b.index)
      if (rows.length !== batch.length) throw new Error('嵌入接口返回的条数不对')
      for (const r of rows) {
        if (this.#dim === null) this.#dim = r.embedding.length
        if (r.embedding.length !== this.#dim) throw new Error('嵌入向量维度与配置不一致')
        out.push(r.embedding)
      }
    }
    return out
  }
}

/** 按环境变量创建；没配置 EMBEDDING_BASE_URL + EMBEDDING_MODEL 时返回 null（只用关键词检索） */
export function createEmbeddingProvider(
  env: NodeJS.ProcessEnv = process.env,
): EmbeddingProvider | null {
  const baseUrl = env.EMBEDDING_BASE_URL?.trim()
  const model = env.EMBEDDING_MODEL?.trim()
  if (!baseUrl || !model) return null
  const dim = env.EMBEDDING_DIM ? Number(env.EMBEDDING_DIM) : null
  return new OpenAiCompatibleEmbedding({
    baseUrl,
    model,
    apiKey: env.EMBEDDING_API_KEY?.trim() || undefined,
    dim: dim && Number.isInteger(dim) && dim > 0 ? dim : null,
  })
}
