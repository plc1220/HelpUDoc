import asyncio
import base64
import json

import httpx

from helpudoc_agent.configuration import ZenovaConfig
from helpudoc_agent.zenova_image import stream_zenova_image

# 1x1 PNG. The real response (probe 2026-12-01) is {"created": ..., "data": [{"b64_json": "<png>"}]}.
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def test_image_is_saved_and_stream_ends_done(tmp_path) -> None:
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"created": 1, "data": [{"b64_json": base64.b64encode(PNG_BYTES).decode()}]})

    config = ZenovaConfig(
        base_url="http://gateway.test/v1",
        image_model="Qwen/Qwen-Image-2.1-3wrr",
        api_key="test-key",
    )

    async def collect():
        transport = httpx.MockTransport(handler)
        return [event async for event in stream_zenova_image(config, tmp_path, "ws-1", "a red bicycle", transport=transport)]

    events = asyncio.run(collect())

    assert requests[0]["model"] == "Qwen/Qwen-Image-2.1-3wrr"
    assert requests[0]["prompt"] == "a red bicycle"
    saved = list(tmp_path.glob("*.png"))
    assert len(saved) == 1
    assert saved[0].read_bytes() == PNG_BYTES
    assert events[-1] == {"type": "done", "status": "completed"}
    # The UI spins a "running" step until a later progress event settles it.
    assert events[-2]["type"] == "progress" and events[-2]["status"] == "completed"
