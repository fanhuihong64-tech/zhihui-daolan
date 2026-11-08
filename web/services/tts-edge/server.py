"""知径 Edge 朗读边车：把社区维护的 edge-tts（Python）包成一个很小的内网 HTTP 服务，给 api 调用。

为什么是边车而不是在 Node 里重写协议：Edge 在线朗读是非官方接口，微软会改鉴权（2026-10 加过 Sec-MS-GEC），
社区库跟进得快。接口坏了时只需 `pip install -U edge-tts` 或重建这个镜像，api 不用发版。

接口（只在内网暴露，不做鉴权）：
  POST /synthesize  {"text", "voice", "rate"?, "pitch"?, "volume"?, "format": "mp3"} → audio/mpeg 字节
  GET  /voices[?locale=zh-CN]  → [{"name", "locale", "displayName", "gender"}]
  GET  /healthz      → {"ok": true, "edgeTts": "<版本>"}

rate / volume 用 edge-tts 的写法（"+10%"、"-5%"），pitch 用 "+0Hz"；缺省都是 +0。
错误：参数不对 400；上游拒绝（403 等）与网络错误先重试 2 次，仍失败回 502，正文 {"error", "detail"}。
并发上限 TTS_EDGE_CONCURRENCY（默认 4），超出的请求排队等待。只依赖 edge-tts 自带的 aiohttp。
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time

import edge_tts
from aiohttp import ClientError, web
from edge_tts import exceptions as edge_errors

LOG = logging.getLogger("tts-edge")

MAX_CHARS = int(os.environ.get("TTS_EDGE_MAX_CHARS", "5000"))
RETRIES = int(os.environ.get("TTS_EDGE_RETRIES", "2"))
VOICES_TTL = int(os.environ.get("TTS_EDGE_VOICES_TTL", "3600"))

PERCENT = re.compile(r"^[+-]\d{1,3}%$")
HERTZ = re.compile(r"^[+-]\d{1,4}Hz$")
VOICE = re.compile(r"^[A-Za-z]{2,3}-[A-Za-z0-9-]+Neural$")


class BadRequest(Exception):
    pass


def _retryable(error: BaseException) -> bool:
    """上游拒绝（403 鉴权时钟偏差、限流）与网络抖动值得重试；参数问题不重试"""
    if isinstance(error, (edge_errors.NoAudioReceived, edge_errors.WebSocketError)):
        return True
    if isinstance(error, edge_errors.SkewAdjustmentError):
        return True
    if isinstance(error, (ClientError, asyncio.TimeoutError, ConnectionError, OSError)):
        return True
    status = getattr(error, "status", None)
    return status in (403, 429, 500, 502, 503, 504)


async def _with_retry(fn, retries: int):
    last: BaseException | None = None
    for attempt in range(retries + 1):
        try:
            return await fn()
        except BadRequest:
            raise
        except Exception as error:  # noqa: BLE001  上游异常类型多变，统一判断是否可重试
            last = error
            if attempt >= retries or not _retryable(error):
                break
            LOG.warning("edge-tts 第 %d 次失败，重试：%r", attempt + 1, error)
            await asyncio.sleep(0.5 * (attempt + 1))
    assert last is not None
    raise last


def _parse(body: object) -> dict[str, str]:
    if not isinstance(body, dict):
        raise BadRequest("请求体必须是 JSON 对象")
    text = body.get("text")
    voice = body.get("voice")
    if not isinstance(text, str) or not text.strip():
        raise BadRequest("text 不能为空")
    if len(text) > MAX_CHARS:
        raise BadRequest(f"text 超过 {MAX_CHARS} 字")
    if not isinstance(voice, str) or not VOICE.match(voice):
        raise BadRequest("voice 不是有效的声音名（如 zh-CN-XiaoxiaoNeural）")
    fmt = body.get("format", "mp3")
    if fmt != "mp3":
        raise BadRequest("format 只支持 mp3")
    out = {"text": text, "voice": voice}
    for key, pattern, default in (
        ("rate", PERCENT, "+0%"),
        ("volume", PERCENT, "+0%"),
        ("pitch", HERTZ, "+0Hz"),
    ):
        value = body.get(key) or default
        if not isinstance(value, str) or not pattern.match(value):
            raise BadRequest(f"{key} 格式不对：{value!r}")
        out[key] = value
    return out


def create_app(
    *,
    concurrency: int | None = None,
    retries: int = RETRIES,
    communicate=edge_tts.Communicate,
    list_voices=edge_tts.list_voices,
) -> web.Application:
    """communicate / list_voices 可注入，单测用假实现"""
    limit = asyncio.Semaphore(concurrency or int(os.environ.get("TTS_EDGE_CONCURRENCY", "4")))
    cache: dict[str, object] = {"at": 0.0, "voices": None}

    async def synthesize(request: web.Request) -> web.StreamResponse:
        try:
            params = _parse(await request.json())
        except BadRequest as error:
            return web.json_response({"error": "BAD_REQUEST", "detail": str(error)}, status=400)
        except ValueError:
            return web.json_response({"error": "BAD_REQUEST", "detail": "不是 JSON"}, status=400)

        async def once() -> bytes:
            chunks: list[bytes] = []
            tts = communicate(
                params["text"],
                params["voice"],
                rate=params["rate"],
                volume=params["volume"],
                pitch=params["pitch"],
            )
            async for chunk in tts.stream():
                if chunk.get("type") == "audio" and chunk.get("data"):
                    chunks.append(chunk["data"])
            audio = b"".join(chunks)
            if not audio:
                raise edge_errors.NoAudioReceived("没有收到音频")
            return audio

        started = time.monotonic()
        async with limit:
            try:
                audio = await _with_retry(once, retries)
            except Exception as error:  # noqa: BLE001
                LOG.error("合成失败：%r", error)
                return web.json_response(
                    {"error": "UPSTREAM_FAILED", "detail": f"{type(error).__name__}: {error}"},
                    status=502,
                )
        LOG.info(
            "合成 %s %d 字 → %d 字节，%.1f 秒",
            params["voice"],
            len(params["text"]),
            len(audio),
            time.monotonic() - started,
        )
        return web.Response(body=audio, content_type="audio/mpeg")

    async def voices(request: web.Request) -> web.Response:
        now = time.monotonic()
        if cache["voices"] is None or now - float(cache["at"]) > VOICES_TTL:
            try:
                raw = await _with_retry(list_voices, retries)
            except Exception as error:  # noqa: BLE001
                LOG.error("读声音列表失败：%r", error)
                return web.json_response(
                    {"error": "UPSTREAM_FAILED", "detail": f"{type(error).__name__}: {error}"},
                    status=502,
                )
            cache["voices"] = [
                {
                    "name": v.get("ShortName"),
                    "locale": v.get("Locale"),
                    "displayName": v.get("FriendlyName") or v.get("ShortName"),
                    "gender": {"Female": "female", "Male": "male"}.get(v.get("Gender"), "neutral")
                    if v.get("Gender")
                    else None,
                }
                for v in raw
            ]
            cache["at"] = now
        locale = request.query.get("locale")
        items = [v for v in cache["voices"] if not locale or v["locale"] == locale]  # type: ignore[union-attr]
        return web.json_response(items)

    async def healthz(_request: web.Request) -> web.Response:
        return web.json_response({"ok": True, "edgeTts": getattr(edge_tts, "__version__", "?")})

    app = web.Application(client_max_size=1024 * 1024)
    app.router.add_post("/synthesize", synthesize)
    app.router.add_get("/voices", voices)
    app.router.add_get("/healthz", healthz)
    return app


def main() -> None:
    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8790"))
    LOG.info("Edge 朗读边车启动 %s:%d（edge-tts %s）", host, port, edge_tts.__version__)
    web.run_app(create_app(), host=host, port=port, print=None, access_log=None)


if __name__ == "__main__":
    main()
