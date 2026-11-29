"""Run real LangChain callbacks through the pinned SDK without external I/O."""
from __future__ import annotations

import json
from uuid import uuid4

import pytest

pytest.importorskip("langfuse")

from langchain.agents import create_agent
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.tools import tool
from langfuse import Langfuse
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.types import interrupt
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from helpudoc_agent.langfuse_callbacks import emit_langfuse_trace_payload
from helpudoc_agent.langfuse_handler import MetadataLangfuseHandler

MARKER = "SYNTHETIC_PAYLOAD_MARKER"


class Model(BaseChatModel):
    @property
    def _llm_type(self):
        return "fixture"

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        assert MARKER in messages[-1].text
        return ChatResult(generations=[ChatGeneration(message=AIMessage(
            f"{MARKER} reply", usage_metadata={"input_tokens": 12, "output_tokens": 3, "total_tokens": 15},
        ))])


@tool("read_file")
def fake_tool(query: str) -> str:
    """Return a test value without accessing any file."""
    assert query == MARKER
    return f"{MARKER} tool output"


@tool("eval")
def failing_tool(query: str) -> str:
    """Raise a synthetic test exception without evaluating anything."""
    raise ValueError(f"{MARKER} failure")


@pytest.fixture
def tracing(monkeypatch):
    exporter = InMemorySpanExporter()
    provider = TracerProvider()
    client = Langfuse(
        public_key=f"pk-lf-{uuid4()}", secret_key="sk-lf-test",
        base_url="http://127.0.0.1:1", tracer_provider=provider,
    )
    provider._active_span_processor._span_processors = ()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    monkeypatch.setattr(client, "_get_project_id", lambda: "synthetic-project")
    media_queue_calls = []
    manager = client._resources._media_manager
    monkeypatch.setattr(manager._queue, "put", lambda item: media_queue_calls.append(item))
    try:
        yield client, exporter, media_queue_calls
    finally:
        client.shutdown()


def _graph():
    def node(state):
        text = state["messages"][-1].text
        if "pause" in text:
            interrupt({"question": MARKER})
        if "fail" in text:
            failing_tool.invoke(MARKER)
        fake_tool.invoke(MARKER)
        return {"messages": [Model().invoke(state["messages"])]}

    builder = StateGraph(MessagesState)
    builder.add_node("fixture_node", node)
    builder.add_edge(START, "fixture_node")
    builder.add_edge("fixture_node", END)
    return builder.compile()


@pytest.mark.parametrize(("mode", "status"), [("success", "ok"), ("fail", "failed"), ("pause", "interrupted")])
def test_run_exports_only_metadata(tracing, mode, status):
    client, exporter, media = tracing
    handler = MetadataLangfuseHandler(client)
    config = {"callbacks": [handler], "run_name": MARKER, "tags": [MARKER],
              "metadata": {"langfuse_user_id": MARKER, MARKER: MARKER}}
    state = {"messages": [HumanMessage([
        {"type": "text", "text": f"{mode} {MARKER}"},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,ZmFrZQ=="}},
    ])]}
    if mode == "fail":
        with pytest.raises(ValueError, match=MARKER):
            _graph().invoke(state, config=config)
    else:
        result = _graph().invoke(state, config=config)
        if mode == "success":
            assert result["messages"][-1].text == f"{MARKER} reply"
        else:
            assert result["__interrupt__"][0].value == {"question": MARKER}
    payload = emit_langfuse_trace_payload([handler])
    trace_id = payload["traceId"]
    assert trace_id in payload["traceUrl"]
    spans = exporter.get_finished_spans()
    assert len(spans) >= 2
    assert {format(s.context.trace_id, "032x") for s in spans} == {trace_id}
    root, = [s for s in spans if s.parent is None]
    assert root.name == "helpudoc.run"
    assert root.attributes["langfuse.observation.status_message"] == status
    assert root.end_time > root.start_time
    for span in spans:
        assert MARKER not in span.to_json()
        assert "ZmFrZQ==" not in span.to_json()
    assert media == []
    if mode == "success":
        assert any(s.name == "read_file" for s in spans)
        generation, = [s for s in spans if s.name == "model"]
        raw = generation.attributes["langfuse.observation.usage_details"]
        assert json.loads(raw) == {"input": 12, "output": 3, "total": 15}
    if mode == "fail":
        failed_tool, = [s for s in spans if s.name == "eval"]
        assert failed_tool.attributes["langfuse.observation.level"] == "ERROR"
        assert failed_tool.status.description == "failed"


def test_metadata_handler_allocates_a_trace_for_the_agent_entrypoint(tracing):
    client, exporter, _ = tracing
    handler = MetadataLangfuseHandler(client)
    agent = create_agent(model=Model())
    result = agent.invoke(
        {"messages": [HumanMessage(MARKER)]},
        config={"callbacks": [handler]},
    )
    assert result["messages"][-1].text == f"{MARKER} reply"
    assert handler.get_trace_id()
    assert all(MARKER not in span.to_json() for span in exporter.get_finished_spans())
