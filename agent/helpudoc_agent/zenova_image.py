"""Image-only chat mode on the Zenova (Zentrix) gateway.

Each message is a standalone prompt sent to `/images/generations`. The PNG is
saved in the workspace, and the backend registers it when the run ends
(commitWorkspaceArtifacts).
"""
from __future__ import annotations

import asyncio
import base64
import logging
from pathlib import Path
from typing import Any, AsyncIterator, Dict
from uuid import uuid4

import httpx

from .api.tool_output import _workspace_files_changed_event
from .configuration import ZenovaConfig

logger = logging.getLogger(__name__)

# A 1024x1024 Qwen-Image took 13 s in the 2026-12-01 probe; 180 s leaves headroom.
IMAGE_TIMEOUT_SECONDS = 180.0
KEEPALIVE_SECONDS = 15.0


async def generate_zenova_image(
    config: ZenovaConfig,
    prompt: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> bytes:
    async with httpx.AsyncClient(timeout=IMAGE_TIMEOUT_SECONDS, transport=transport) as client:
        response = await client.post(
            f"{config.base_url}/images/generations",
            headers={"Authorization": f"Bearer {config.api_key}"},
            json={
                "model": config.image_model,
                "prompt": prompt,
                "n": 1,
                "size": "1024x1024",
                "response_format": "b64_json",
            },
        )
    response.raise_for_status()
    return base64.b64decode(response.json()["data"][0]["b64_json"])


async def stream_zenova_image(
    config: ZenovaConfig,
    workspace_root: Path,
    workspace_id: str,
    prompt: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> AsyncIterator[Dict[str, Any]]:
    """Yield HelpUDoc stream events for one image generation."""
    step = {"type": "progress", "phase": "generating_image", "label": "Generating image"}
    yield {**step, "status": "running"}
    task = asyncio.create_task(generate_zenova_image(config, prompt, transport=transport))
    try:
        while not (await asyncio.wait({task}, timeout=KEEPALIVE_SECONDS))[0]:
            yield {"type": "keepalive"}
        image_bytes = task.result()
    except Exception as exc:  # noqa: BLE001 - reported to the user as a failed run
        logger.warning("Zenova image generation failed: %s", exc)
        yield {**step, "status": "error"}
        yield {"type": "done", "status": "failed", "error": f"Image generation failed: {exc}"}
        return
    finally:
        task.cancel()  # no-op once finished; stops the request if the client disconnects

    workspace_root.mkdir(parents=True, exist_ok=True)
    filename = f"qwen-image-{uuid4().hex[:8]}.png"
    (workspace_root / filename).write_bytes(image_bytes)
    yield _workspace_files_changed_event(workspace_id, [{"path": filename}])
    yield {"type": "token", "content": f"Generated `{filename}`.", "role": "assistant"}
    # The UI spins a "running" step until a later progress event settles it.
    yield {**step, "status": "completed"}
    yield {"type": "done", "status": "completed"}
