import json

import httpx

from helpudoc_agent.configuration import ZenovaConfig
from helpudoc_agent.zenova_chat import create_zenova_chat_model

MODEL = "Inferact/Qwen3.8-27B-NVFP4-rqiz"

# Shortened from probe 3 against the Zenova gateway on 2026-11-27.
PROBE_3_CHUNKS = [
    {"choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}, "finish_reason": None}]},
    {"choices": [{"index": 0, "delta": {"reasoning": "User wants"}, "finish_reason": None}]},
    {"choices": [{"index": 0, "delta": {"reasoning": " weather."}, "finish_reason": None}]},
    {"choices": [{"index": 0, "delta": {"tool_calls": [{"id": "chatcmpl-tool-b53edcfe543c1681", "type": "function", "index": 0, "function": {"name": "get_weather"}}]}, "finish_reason": None}]},
    {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": "{\"city\": \""}}]}, "finish_reason": None}]},
    {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": "Kuala Lumpur\"}"}}]}, "finish_reason": None}]},
    {"choices": [{"index": 0, "delta": {"model_gateway_tool_call_complete": {"index": 0, "id": "chatcmpl-tool-b53edcfe543c1681", "name": "get_weather"}}, "finish_reason": None}]},
    {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]},
    {"choices": [], "usage": {"prompt_tokens": 320, "total_tokens": 387, "completion_tokens": 67}},
]


def _sse_body() -> bytes:
    lines = []
    for chunk in PROBE_3_CHUNKS:
        payload = {"id": "chatcmpl-r44043", "object": "chat.completion.chunk", "created": 1795773094, "model": MODEL, **chunk}
        lines.append(f"data: {json.dumps(payload)}\n\n")
    lines.append("data: [DONE]\n\n")
    return "".join(lines).encode()


def test_streamed_reasoning_and_tool_call_come_out() -> None:
    transport = httpx.MockTransport(
        lambda request: httpx.Response(200, headers={"content-type": "text/event-stream"}, content=_sse_body())
    )
    config = ZenovaConfig(base_url="http://gateway.test/v1", chat_model=MODEL, api_key="test-key")
    model = create_zenova_chat_model(config, http_client=httpx.Client(transport=transport))

    merged = None
    for chunk in model.stream("What is the weather in Kuala Lumpur?"):
        merged = chunk if merged is None else merged + chunk

    assert merged.additional_kwargs["reasoning_content"] == "User wants weather."
    # The v3 event stream only carries reasoning that shows up as a content block.
    assert {"type": "reasoning", "reasoning": "User wants weather."} in merged.content_blocks
    assert merged.tool_calls == [
        {"name": "get_weather", "args": {"city": "Kuala Lumpur"}, "id": "chatcmpl-tool-b53edcfe543c1681", "type": "tool_call"}
    ]
