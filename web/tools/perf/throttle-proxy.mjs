#!/usr/bin/env node
/**
 * 上行限速代理（B4-1）：量「跨境 5 Mbps 上行」下的上传体验。
 *
 * Playwright 的 CDP `Network.emulateNetworkConditions` 对请求体上传不可靠（实测限不住），
 * 所以在浏览器/脚本与 API 之间插一层会真的按字节速率转发的代理：
 *
 *   node tools/perf/throttle-proxy.mjs --listen 3199 --target http://127.0.0.1:3100 \
 *        --up 5000000 --delay 150
 *
 * - `--up` 上行字节/秒（默认 5 Mbps ≈ 625000 B/s）；`--down` 下行（默认不限）
 * - `--delay` 每个请求先等这么多毫秒再开始转发（模拟跨境 RTT）
 * - 只对请求体限速；响应头与响应体照常（下行要测时给 --down）
 *
 * 代理不做 TLS、不落盘、不记录请求体；测试结束 Ctrl-C 即可。
 */
import { createServer, request as httpRequest } from 'node:http'

const args = new Map()
for (let i = 2; i < process.argv.length; i += 1) {
  const key = process.argv[i]
  if (!key.startsWith('--')) continue
  const value = process.argv[i + 1]
  if (value && !value.startsWith('--')) {
    args.set(key.slice(2), value)
    i += 1
  } else args.set(key.slice(2), 'true')
}

const listen = Number(args.get('listen') ?? 3199)
const target = new URL(args.get('target') ?? 'http://127.0.0.1:3100')
const upBytesPerSecond = Number(args.get('up') ?? 5_000_000 / 8)
const downBytesPerSecond = Number(args.get('down') ?? 0)
const delayMs = Number(args.get('delay') ?? 0)

/** 按字节速率转发：每 50ms 放出 rate*0.05 字节（至少 1 字节，避免死等） */
function throttle(rate) {
  const sliceMs = 50
  const slice = Math.max(1024, Math.round((rate * sliceMs) / 1000))
  let windowStart = Date.now()
  let windowBytes = 0
  return async function* (source) {
    for await (const chunk of source) {
      let offset = 0
      while (offset < chunk.length) {
        const budget = slice - windowBytes
        const take = Math.min(Math.max(1, budget), chunk.length - offset)
        yield chunk.subarray(offset, offset + take)
        offset += take
        windowBytes += take
        if (windowBytes >= slice) {
          const wait = sliceMs - (Date.now() - windowStart)
          if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
          windowStart = Date.now()
          windowBytes = 0
        }
      }
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const server = createServer(async (req, res) => {
  if (delayMs > 0) await sleep(delayMs)
  const upstream = httpRequest(
    {
      hostname: target.hostname,
      port: target.port || 80,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: target.host },
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
      if (downBytesPerSecond > 0) {
        const pump = async () => {
          for await (const chunk of throttle(downBytesPerSecond)(upstreamRes)) res.write(chunk)
          res.end()
        }
        void pump()
      } else upstreamRes.pipe(res)
    },
  )
  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' })
      res.end('{"code":"PROXY_ERROR","status":502,"message":"上游不可达"}')
    } else res.destroy()
  })
  // 客户端中途断开（断网续传测试会这么做）：把上游也放掉，代理进程不退出
  req.on('error', () => upstream.destroy())
  req.on('aborted', () => upstream.destroy())
  res.on('close', () => {
    if (!res.writableEnded) upstream.destroy()
  })
  if (req.method === 'PUT' || req.method === 'POST') {
    if (upBytesPerSecond > 0) {
      try {
        for await (const chunk of throttle(upBytesPerSecond)(req)) {
          if (req.destroyed || upstream.destroyed) break
          if (!upstream.write(chunk)) await new Promise((r) => upstream.once('drain', r))
        }
        upstream.end()
      } catch {
        upstream.destroy()
      }
    } else req.pipe(upstream)
  } else {
    req.pipe(upstream)
  }
})

server.listen(listen, '127.0.0.1', () => {
  console.log(
    `限速代理 http://127.0.0.1:${listen} → ${target.origin} · 上行 ${(upBytesPerSecond * 8) / 1e6} Mbps · 延迟 ${delayMs}ms`,
  )
})
