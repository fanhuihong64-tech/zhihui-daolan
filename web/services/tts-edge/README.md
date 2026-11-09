# Edge 朗读边车（tts-edge）

把社区维护的 Python 库 [edge-tts](https://github.com/rany2/edge-tts) 包成一个内网 HTTP 服务，api 经 `TTS_EDGE_URL` 调它合成讲解音频。免费、不用注册微软账号，但它用的是 Edge 浏览器「大声朗读」的**非官方接口**：微软随时可能改协议（2026-10 就改过一次鉴权，加了 Sec-MS-GEC 令牌），所以协议实现交给社区库，本服务只做薄薄一层，坏了可以单独升级，不用动 api。

## 接口（只在内网暴露，不做鉴权）

| 方法 | 路径                   | 说明                                                                                                                                 |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| POST | `/synthesize`          | JSON `{text, voice, rate?, pitch?, volume?, format: "mp3"}` → `audio/mpeg` 字节。`rate`/`volume` 写 `+10%`、`-5%`，`pitch` 写 `+0Hz` |
| GET  | `/voices?locale=zh-CN` | 声音列表 `[{name, locale, displayName, gender}]`（缓存 1 小时）                                                                      |
| GET  | `/healthz`             | `{ok: true, edgeTts: "<版本>"}`                                                                                                      |

参数不对回 400；上游拒绝（403、限流）或网络错误先重试 2 次，仍失败回 502 `{error: "UPSTREAM_FAILED", detail}`。

环境变量：`PORT`（默认 8790）、`TTS_EDGE_CONCURRENCY`（同时合成上限，默认 4，超出排队）、`TTS_EDGE_RETRIES`（默认 2）、`TTS_EDGE_MAX_CHARS`（单次最多字数，默认 5000）、`LOG_LEVEL`。

## 运行

```bash
pip install -r requirements.txt
python server.py                       # 监听 0.0.0.0:8790
python -m unittest -v test_server      # 单测（假的 edge-tts，不连网）
```

开发沙箱里如果设置了 HTTP(S)_PROXY，要去掉代理再启动（edge-tts 经代理连接会报 `':' not allowed in login`）：
`env -u HTTPS_PROXY -u HTTP_PROXY python server.py`。

私有化部署里它是可选服务：`docker compose --profile tts-edge up -d tts-edge`，并在 `.env` 设 `TTS_EDGE_URL=http://tts-edge:8790`。

## 接口坏了怎么办

症状：讲解音频批次大量失败，错误是「语音服务暂时不可用」，边车日志里是 403 / `WebSocketError` / `NoAudioReceived`。

1. 先看社区库有没有新版：<https://pypi.org/project/edge-tts/>。
2. 本机运行：`pip install -U edge-tts` 后重启 `server.py`。
3. 容器部署：重建镜像（`--no-cache` 才会拉到最新库）：

   ```bash
   docker compose build --no-cache tts-edge && docker compose --profile tts-edge up -d tts-edge
   ```

   或等下一个版本的 `zhijing-tts-edge` 镜像（每次发版都会用当时最新的 edge-tts 重建）。
4. 一时修不好：没有备用的语音提供方，已生成的音频不受影响；新生成会暂停（批次记为失败可重试），等边车恢复后在后台重新生成即可。
