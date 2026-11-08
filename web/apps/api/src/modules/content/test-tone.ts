/**
 * 测试音调提供方（只给端到端冒烟用，不是业务数据）：每次合成同样一段 1 秒 440 Hz 正弦波 WAV，
 * 之后照常走真实的转码（opus / mp3）、响度归一、去重与存储。
 * 只有设置 ZJ_TTS_TEST_TONE=1 且不是生产环境时才启用（server.ts）；生产进程里是真实提供方（Edge 朗读或 Azure）。
 */
import { spawn } from 'node:child_process'
import type { TtsProvider } from './speech.js'

export class TestToneProvider implements TtsProvider {
  readonly id = 'azure-speech'
  capabilities() {
    return { formats: ['pcm' as const], maxCharsPerRequest: 3000, ssml: 'full' as const }
  }
  async listVoices() {
    return []
  }
  synthesize(req: { ssml: string }): Promise<{ audio: Uint8Array; billedChars: number }> {
    return new Promise((resolve, reject) => {
      const args = ['-hide_banner', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1']
      const child = spawn('ffmpeg', [...args, '-ar', '48000', '-ac', '1', '-f', 'wav', '-'], {
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const out: Buffer[] = []
      child.stdout.on('data', (d: Buffer) => out.push(d))
      child.on('error', reject)
      child.on('close', (code) =>
        code === 0
          ? resolve({
              audio: new Uint8Array(Buffer.concat(out)),
              billedChars: req.ssml.replace(/<[^>]+>/g, '').length,
            })
          : reject(new Error(`ffmpeg 生成测试音调失败（${code}）`)),
      )
    })
  }
}
