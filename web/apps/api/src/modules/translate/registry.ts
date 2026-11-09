/**
 * 语音翻译提供方登记表（多语言与语音 §6.3）。每个提供方声明：能力（识别 / 翻译各支持哪些语种）、要填的设置
 * （非密的进 options，secret 只进密钥表）、以及怎么由配置造出识别器与翻译器；合成一律复用讲解音频的 TTS 管线。
 *
 * 生产登记表目前是空的，这是有意的：
 * - 云端一体与云端组合档的现成服务（各家云厂商的语音翻译、国内云的识别与机器翻译）都要付费账号或实名 / 企业主体，
 *   按交代不接；没有提供方时一切照常，翻译走常用短语库（§6.4），不报错。
 * - 免费、免实名、可商用的开源方案只留扩展点，接入时在这里加一条：
 *   - 识别：sherpa-onnx（Apache-2.0）+ SenseVoice 等模型，服务端私有化部署成内网 HTTP 服务（local = true）；
 *   - 翻译：Opus-MT（CC-BY 4.0，须署名）用 CTranslate2 / ONNX Runtime 跑成内网服务；不用 NLLB-200（CC-BY-NC，禁止商用）。
 *   每个模型的许可单独核实后再登记（§10）。
 * 测试用的本地假提供方只在测试里经 SpeechTranslateService 的 providers 注入，不进这张表。
 */
import type {
  SpeechRecognizer,
  SpeechTranslateProviderOption,
  TextTranslator,
} from '@zhijing/contract'

export interface SpeechTranslateDescriptor {
  /** 给后台看的说明与要填的设置；capabilities.synthesize 一律为 null（合成走 TTS 管线） */
  option: SpeechTranslateProviderOption
  /** 由已校验过的配置造出识别器（可以没有：只能处理文字轮）与翻译器 */
  create(config: { options: Readonly<Record<string, string>>; key: string | null }): {
    recognizer: SpeechRecognizer | null
    translator: TextTranslator
  }
}

export const PRODUCTION_SPEECH_TRANSLATE_PROVIDERS: readonly SpeechTranslateDescriptor[] = []

/** 必填项里还缺哪些（secret 看是否有密钥） */
export function missingFields(
  option: SpeechTranslateProviderOption,
  options: Readonly<Record<string, string>>,
  hasKey: boolean,
) {
  const missing: string[] = []
  for (const f of option.fields) {
    if (f.kind === 'secret') {
      if (f.required && !hasKey) missing.push(f.key)
      continue
    }
    const v = options[f.key]?.trim() ?? ''
    if (f.required && !v) missing.push(f.key)
    else if (v && f.kind === 'url' && !/^https?:\/\/[^\s/]+/.test(v)) missing.push(f.key)
  }
  return missing
}
