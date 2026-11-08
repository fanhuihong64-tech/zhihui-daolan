/**
 * 仅测试用的本地假语音翻译提供方（不进生产登记表，不调任何外部服务，不是业务数据）。
 * - 识别：「音频」里每个采样就是一个字符的码位（低 16 位），测试用 encodeText 造音频；确定性、可回放。
 * - 翻译：查测试给的对照表，查不到就输出「[目标语种] 原文」。可设 fail / delayMs 测降级与超时。
 */
import type {
  RecognizeRequest,
  SpeechRecognizer,
  SpeechTranslateErrorKey,
  TextTranslator,
  TranslateRequest,
} from '@zhijing/contract'
import { SpeechTranslateError } from '../src/modules/translate/composite.js'
import type { SpeechTranslateDescriptor } from '../src/modules/translate/registry.js'

export function encodeText(text: string): Int16Array {
  return Int16Array.from([...text].map((c) => ((c.codePointAt(0) ?? 0) << 16) >> 16))
}

export function pcmBase64(text: string) {
  const pcm = encodeText(text)
  return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64')
}

export class FakeRecognizer implements SpeechRecognizer {
  readonly id = 'fake-asr'
  constructor(readonly langs: string[] = ['zh-Hans', 'en', 'ja']) {}
  capabilities() {
    return { langs: this.langs, autoDetect: false, streaming: false }
  }
  async recognize(req: RecognizeRequest) {
    const text = String.fromCodePoint(...Array.from(req.pcm16k, (s) => s & 0xffff))
    return { text, lang: req.langs[0] ?? 'zh-Hans', confidence: 0.9 }
  }
}

export class FakeTranslator implements TextTranslator {
  readonly id = 'fake-mt'
  calls = 0
  fail: SpeechTranslateErrorKey | null = null
  delayMs = 0
  lastKeyUsed: string | null = null
  constructor(
    readonly langs: string[] = ['zh-Hans', 'en', 'ja'],
    readonly table: Record<string, string> = {},
  ) {}
  capabilities() {
    return { langs: this.langs, glossary: false }
  }
  async translate(req: TranslateRequest) {
    this.calls += 1
    if (this.delayMs)
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, this.delayMs)
        req.signal?.addEventListener('abort', () => {
          clearTimeout(t)
          reject(new Error('aborted'))
        })
      })
    if (this.fail) throw new SpeechTranslateError(this.fail, '假提供方按要求失败')
    return { text: this.table[`${req.from}>${req.to}:${req.text}`] ?? `[${req.to}] ${req.text}` }
  }
}

/** 登记成一个「提供方」：要填 endpoint（url）与密钥 apiKey；create 拿到的密钥记下来供断言 */
export function fakeDescriptor(parts: {
  recognizer: FakeRecognizer | null
  translator: FakeTranslator
}): SpeechTranslateDescriptor & { seenKeys: (string | null)[] } {
  const seenKeys: (string | null)[] = []
  return {
    seenKeys,
    option: {
      id: 'test-fake',
      label: '测试用假提供方',
      description: '仅测试：确定性的识别与翻译，不调任何外部服务',
      official: false,
      free: true,
      local: true,
      capabilities: {
        recognize: parts.recognizer?.capabilities() ?? null,
        translate: parts.translator.capabilities(),
        synthesize: null,
      },
      fields: [
        {
          key: 'endpoint',
          label: '服务地址',
          kind: 'url',
          required: true,
          placeholder: 'http://127.0.0.1:9000',
          hint: null,
        },
        {
          key: 'apiKey',
          label: '密钥',
          kind: 'secret',
          required: true,
          placeholder: null,
          hint: null,
        },
      ],
    },
    create({ key }) {
      seenKeys.push(key)
      return { recognizer: parts.recognizer, translator: parts.translator }
    },
  }
}
