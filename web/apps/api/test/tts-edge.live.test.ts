import { type ChildProcess, spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildSsml,
  DEFAULT_VOICES,
  EdgeProvider,
  postprocess,
} from '../src/modules/content/speech.js'

/**
 * 真实冒烟（默认跳过）：ZJ_TTS_EDGE_LIVE=1 时在本机真的起 Edge 朗读边车（web/services/tts-edge，需要
 * python3 与 pip install -r requirements.txt），连微软的在线朗读生成一段中文与一段日文，走完整后处理，
 * 确认拿到非空的 MP3 与 Opus。ZJ_TTS_EDGE_OUT=<目录> 时把结果文件写出来试听。
 * 启动边车时去掉 HTTP(S)_PROXY：edge-tts 经代理连接会报「':' not allowed in login」。
 * 失败多半是微软改了接口：pip install -U edge-tts 后再跑。
 */
const live = process.env.ZJ_TTS_EDGE_LIVE === '1'
const here = dirname(fileURLToPath(import.meta.url))
const serverPy = resolve(here, '../../../services/tts-edge/server.py')

async function freePort() {
  return new Promise<number>((ok, fail) => {
    const srv = createServer()
    srv.on('error', fail)
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port
      srv.close(() => ok(port))
    })
  })
}

describe.skipIf(!live)('Edge 朗读真实冒烟（ZJ_TTS_EDGE_LIVE=1）', () => {
  let sidecar: ChildProcess
  let url: string

  beforeAll(async () => {
    const port = await freePort()
    url = `http://127.0.0.1:${port}`
    const env: NodeJS.ProcessEnv = { ...process.env, HOST: '127.0.0.1', PORT: String(port) }
    for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'ALL_PROXY'])
      delete env[k]
    sidecar = spawn('python3', [serverPy], { env, stdio: ['ignore', 'inherit', 'inherit'] })
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${url}/healthz`)).ok) return
      } catch {}
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error('Edge 朗读边车 10 秒内没起来')
  }, 20_000)

  afterAll(() => {
    sidecar?.kill()
  })

  it.each([
    ['zh-CN', '欢迎来到韶山。请沿着步道向前走，右手边就是游客中心。'],
    ['ja-JP', '韶山へようこそ。この先の遊歩道をまっすぐお進みください。'],
  ])(
    '%s：真实合成 → 非空 MP3 → 后处理出 Opus + MP3',
    async (locale, text) => {
      const provider = new EdgeProvider({ url })
      const voice = {
        voice: DEFAULT_VOICES[locale] as string,
        voiceLocale: locale,
        rate: 1,
        pitch: 0,
      }
      const { ssml } = buildSsml(text, voice, [])
      const raw = await provider.synthesize({ ssml })
      expect(raw.container).toBe('mp3')
      expect(raw.audio.byteLength).toBeGreaterThan(2000)
      const out = await postprocess(raw.audio, -16, raw.container)
      expect(out.opus.byteLength).toBeGreaterThan(1000)
      expect(out.mp3.byteLength).toBeGreaterThan(1000)
      expect(out.durationMs).toBeGreaterThan(1500)
      console.info(
        `[tts-edge live] ${locale} ${voice.voice}：边车 MP3 ${raw.audio.byteLength} 字节 → ` +
          `Opus ${out.opus.byteLength} 字节、MP3 ${out.mp3.byteLength} 字节，${out.durationMs} ms，${out.loudnessLufs} LUFS`,
      )
      const dir = process.env.ZJ_TTS_EDGE_OUT
      if (dir) {
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, `${locale}.raw.mp3`), raw.audio)
        await writeFile(join(dir, `${locale}.opus`), out.opus)
        await writeFile(join(dir, `${locale}.mp3`), out.mp3)
      }
    },
    60_000,
  )

  it('声音列表：中日韩英都有，含默认音色', async () => {
    const provider = new EdgeProvider({ url })
    const all = await provider.listVoices()
    expect(all.length).toBeGreaterThan(100)
    for (const locale of ['zh-CN', 'ja-JP', 'ko-KR', 'en-US'])
      expect(all.some((v) => v.name === DEFAULT_VOICES[locale])).toBe(true)
  }, 30_000)
})
