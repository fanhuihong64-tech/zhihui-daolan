import { spawnSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * 假的 Edge 朗读边车（不是业务数据）：与 web/services/tts-edge 同样的 HTTP 接口，合成时返回一段 ffmpeg 生成的
 * 1 秒 440 Hz 正弦波 MP3，并记下每次请求体。failNext 让接下来几次合成回指定状态码。
 */
export interface FakeTtsEdge {
  url: string
  requests: { text: string; voice: string; rate: string; pitch: string; format: string }[]
  failNext: { status: number; times: number }
  close(): Promise<void>
}

export function sineMp3(): Uint8Array {
  const out = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-ac',
      '1',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '48k',
      '-f',
      'mp3',
      '-',
    ],
    { maxBuffer: 1 << 24 },
  )
  if (out.status !== 0) throw new Error('ffmpeg 生成测试 MP3 失败')
  return new Uint8Array(out.stdout)
}

export async function startFakeTtsEdge(): Promise<FakeTtsEdge> {
  const mp3 = sineMp3()
  const state: Omit<FakeTtsEdge, 'url' | 'close'> = {
    requests: [],
    failNext: { status: 502, times: 0 },
  }
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x')
      if (req.method === 'POST' && url.pathname === '/synthesize') {
        state.requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        if (state.failNext.times > 0) {
          state.failNext.times -= 1
          res.writeHead(state.failNext.status, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: 'UPSTREAM_FAILED', detail: 'fake' }))
          return
        }
        res.writeHead(200, { 'content-type': 'audio/mpeg' })
        res.end(mp3)
        return
      }
      if (req.method === 'GET' && url.pathname === '/voices') {
        const all = [
          {
            name: 'zh-CN-XiaoxiaoNeural',
            locale: 'zh-CN',
            displayName: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
            gender: 'female',
          },
          { name: 'ja-JP-KeitaNeural', locale: 'ja-JP', displayName: 'Keita', gender: 'male' },
        ]
        const locale = url.searchParams.get('locale')
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(all.filter((v) => !locale || v.locale === locale)))
        return
      }
      if (url.pathname === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"ok":true}')
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return Object.assign(state, {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  })
}
