"""边车单测：注入假的 edge-tts（不连网），校验参数校验、重试、并发上限与声音列表。运行：python3 -m unittest -v"""

import asyncio
import unittest

from aiohttp.test_utils import TestClient, TestServer
from edge_tts import exceptions as edge_errors

from server import create_app


class FakeCommunicate:
    calls: list[dict] = []
    fail_times = 0
    active = 0
    peak = 0

    def __init__(self, text, voice, *, rate, volume, pitch):
        FakeCommunicate.calls.append(
            {"text": text, "voice": voice, "rate": rate, "volume": volume, "pitch": pitch}
        )

    async def stream(self):
        FakeCommunicate.active += 1
        FakeCommunicate.peak = max(FakeCommunicate.peak, FakeCommunicate.active)
        try:
            await asyncio.sleep(0.02)
            if FakeCommunicate.fail_times > 0:
                FakeCommunicate.fail_times -= 1
                raise edge_errors.WebSocketError("403 Invalid response status")
            yield {"type": "WordBoundary"}
            yield {"type": "audio", "data": b"ID3fake"}
            yield {"type": "audio", "data": b"mp3"}
        finally:
            FakeCommunicate.active -= 1


async def fake_voices():
    return [
        {"ShortName": "zh-CN-XiaoxiaoNeural", "Locale": "zh-CN", "Gender": "Female",
         "FriendlyName": "Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)"},
        {"ShortName": "ja-JP-KeitaNeural", "Locale": "ja-JP", "Gender": "Male"},
    ]


class SidecarTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        FakeCommunicate.calls = []
        FakeCommunicate.fail_times = 0
        FakeCommunicate.peak = 0
        app = create_app(concurrency=2, communicate=FakeCommunicate, list_voices=fake_voices)
        self.client = TestClient(TestServer(app))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()

    async def test_synthesize(self):
        res = await self.client.post(
            "/synthesize",
            json={"text": "韶山欢迎您。", "voice": "zh-CN-XiaoxiaoNeural", "rate": "+10%", "format": "mp3"},
        )
        self.assertEqual(res.status, 200)
        self.assertEqual(res.content_type, "audio/mpeg")
        self.assertEqual(await res.read(), b"ID3fakemp3")
        self.assertEqual(FakeCommunicate.calls[0]["rate"], "+10%")
        self.assertEqual(FakeCommunicate.calls[0]["pitch"], "+0Hz")

    async def test_bad_request(self):
        for body in (
            {"text": "", "voice": "zh-CN-XiaoxiaoNeural"},
            {"text": "你好", "voice": "bad voice"},
            {"text": "你好", "voice": "zh-CN-XiaoxiaoNeural", "rate": "fast"},
            {"text": "你好", "voice": "zh-CN-XiaoxiaoNeural", "format": "wav"},
        ):
            res = await self.client.post("/synthesize", json=body)
            self.assertEqual(res.status, 400, body)
        self.assertEqual(FakeCommunicate.calls, [])

    async def test_retry_then_success(self):
        FakeCommunicate.fail_times = 2
        res = await self.client.post("/synthesize", json={"text": "你好", "voice": "zh-CN-XiaoxiaoNeural"})
        self.assertEqual(res.status, 200)
        self.assertEqual(len(FakeCommunicate.calls), 3)

    async def test_retry_exhausted(self):
        FakeCommunicate.fail_times = 3
        res = await self.client.post("/synthesize", json={"text": "你好", "voice": "zh-CN-XiaoxiaoNeural"})
        self.assertEqual(res.status, 502)
        self.assertEqual((await res.json())["error"], "UPSTREAM_FAILED")

    async def test_concurrency_limit(self):
        body = {"text": "你好", "voice": "zh-CN-XiaoxiaoNeural"}
        results = await asyncio.gather(*[self.client.post("/synthesize", json=body) for _ in range(6)])
        self.assertTrue(all(r.status == 200 for r in results))
        self.assertLessEqual(FakeCommunicate.peak, 2)

    async def test_voices_and_health(self):
        res = await self.client.get("/voices", params={"locale": "zh-CN"})
        items = await res.json()
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["name"], "zh-CN-XiaoxiaoNeural")
        self.assertEqual(items[0]["gender"], "female")
        health = await (await self.client.get("/healthz")).json()
        self.assertTrue(health["ok"])


if __name__ == "__main__":
    unittest.main()
