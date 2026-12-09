import base64
import hashlib
import hmac
import json
import time
from unittest.mock import MagicMock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from helpudoc_agent.api.routes import chat as chat_routes
from helpudoc_agent.configuration import load_settings
from helpudoc_agent.runtime.agent_registry import AgentRegistry


def _token(workspace_id: str) -> str:
    encode = lambda content: base64.urlsafe_b64encode(content).decode().rstrip("=")
    header = encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    payload = encode(json.dumps({"userId": "user-one", "workspaceId": workspace_id, "exp": time.time() + 60}).encode())
    signature = encode(hmac.new(b"test-secret", f"{header}.{payload}".encode(), hashlib.sha256).digest())
    return f"{header}.{payload}.{signature}"


def test_image_persona_from_frontend_streams_the_zenova_image(monkeypatch) -> None:
    calls = []

    async def fake_image_stream(*args):
        calls.append(args)
        yield {"type": "done"}

    async def no_agent(*args, **kwargs):
        raise ValueError("the image persona must not build an agent")

    monkeypatch.setattr(chat_routes, "stream_zenova_image", fake_image_stream)
    settings = load_settings()
    registry = AgentRegistry(settings, tool_factory=None)
    monkeypatch.setattr(registry, "get_or_create", no_agent)
    app = FastAPI()
    chat_routes.register_chat_routes(
        app,
        settings=settings,
        memory_store_manager=MagicMock(),
        registry=registry,
        gemini_manager=MagicMock(),
        source_tracker=MagicMock(),
        agent_jwt_secret="test-secret",
    )

    # "qwen-image-2.1" is the persona name the frontend sends (personas.ts).
    response = TestClient(app).post(
        "/agents/qwen-image-2.1/workspace/ws-1/chat/stream",
        json={"message": "a red bicycle"},
        headers={"Authorization": f"Bearer {_token('ws-1')}"},
    )

    assert response.status_code == 200, response.text
    assert len(calls) == 1
