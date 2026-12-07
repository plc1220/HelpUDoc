"""Send explicitly allowed observability metadata, never LangChain payloads."""

from __future__ import annotations

from asyncio import CancelledError
from collections.abc import Mapping
from functools import lru_cache
from typing import Any
from uuid import UUID

from langchain_core.callbacks import BaseCallbackHandler
from langfuse import Langfuse
from langgraph.errors import GraphInterrupt
from opentelemetry import context
from opentelemetry.sdk.trace import TracerProvider

# Tool strings can originate in workspace or MCP configuration. Unknown tools
# still get a span, but only built-in names are exported as labels.
_TOOL_NAMES = frozenset({
    "eval", "run_skill_python_script", "ls", "glob", "grep", "read_file", "write_file",
    "edit_file", "write_todos", "list_skills", "load_skill", "get_image_url",
    "request_clarification", "request_human_action", "request_plan_approval",
    "request_interaction", "workflow_action", "task",
})


@lru_cache(maxsize=1)
def metadata_client(public_key: str, secret_key: str, base_url: str) -> Langfuse:
    # Do not attach this exporter's processor to the application's global tracer.
    return Langfuse(public_key=public_key, secret_key=secret_key, base_url=base_url, tracer_provider=TracerProvider())


def _token_counts(response: Any) -> dict[str, int]:
    counts: dict[str, int] = {}
    # Alternatives for one prompt may share the same usage; use the first
    # generation reporting usage in each input group, not every alternative.
    for batch in response.generations:
        for generation in batch:
            usage = getattr(getattr(generation, "message", None), "usage_metadata", None)
            if isinstance(usage, Mapping):
                for field in ("input_tokens", "output_tokens", "total_tokens"):
                    value = usage.get(field)
                    if type(value) is int and value >= 0:
                        key = field.removesuffix("_tokens")
                        counts[key] = counts.get(key, 0) + value
                break
    if not counts and isinstance(response.llm_output, Mapping):
        usage = response.llm_output.get("token_usage")
        if isinstance(usage, Mapping):
            for source, target in (("prompt_tokens", "input"), ("completion_tokens", "output"), ("total_tokens", "total")):
                value = usage.get(source)
                if type(value) is int and value >= 0:
                    counts[target] = value
    return counts


class MetadataLangfuseHandler(BaseCallbackHandler):
    """Only project data we construct here crosses into the Langfuse SDK."""

    def __init__(self, client: Langfuse):
        self.client = client
        self._runs: dict[UUID, Any] = {}
        self._parents: dict[UUID, UUID | None] = {}
        self._interrupted: set[UUID] = set()
        self._root_trace_id: str | None = None

    def get_trace_id(self) -> str | None:
        return self._root_trace_id

    def get_trace_url(self, trace_id: str) -> str | None:
        return self.client.get_trace_url(trace_id=trace_id)

    def _start(self, run_id: UUID, parent_id: UUID | None, name: str, kind: str) -> None:
        if parent_id is not None:
            parent = self._runs.get(parent_id)
            if parent is None:
                return
            span = parent.start_observation(name=name, as_type=kind)
        else:
            # A separate root also prevents inheritance of framework or request baggage.
            token = context.attach(context.Context())
            try:
                span = self.client.start_observation(name=name, as_type=kind)
            finally:
                context.detach(token)
            self._root_trace_id = span.trace_id
        self._runs[run_id] = span
        self._parents[run_id] = parent_id

    def _finish(self, run_id: UUID, status: str, **kwargs: Any) -> None:
        self._parents.pop(run_id, None)
        self._interrupted.discard(run_id)
        span = self._runs.pop(run_id, None)
        if span is None:
            return
        try:
            span.update(
                level="ERROR" if status == "failed" else "DEFAULT",
                status_message=status,
                **kwargs,
            )
        finally:
            span.end()

    def _error(self, run_id: UUID, error: BaseException) -> None:
        status = (
            "interrupted" if isinstance(error, GraphInterrupt)
            else "cancelled" if isinstance(error, CancelledError)
            else "failed"
        )
        if status == "interrupted":
            parent_id = self._parents.get(run_id)
            while parent_id is not None:
                self._interrupted.add(parent_id)
                parent_id = self._parents.get(parent_id)
        self._finish(run_id, status)

    def on_chain_start(self, serialized, inputs, *, run_id, parent_run_id=None, **kwargs):
        self._start(run_id, parent_run_id, "helpudoc.run" if parent_run_id is None else "chain", "chain")

    def on_chain_end(self, outputs, *, run_id, **kwargs):
        interrupted = run_id in self._interrupted or (
            isinstance(outputs, dict) and bool(outputs.get("__interrupt__"))
        )
        self._finish(run_id, "interrupted" if interrupted else "ok")

    def on_chain_error(self, error, *, run_id, **kwargs):
        self._error(run_id, error)

    def on_chat_model_start(self, serialized, messages, *, run_id, parent_run_id=None, **kwargs):
        self._start(run_id, parent_run_id, "model", "generation")

    def on_llm_start(self, serialized, prompts, *, run_id, parent_run_id=None, **kwargs):
        self._start(run_id, parent_run_id, "model", "generation")

    def on_llm_end(self, response, *, run_id, **kwargs):
        self._finish(run_id, "ok", usage_details=_token_counts(response) or None)

    def on_llm_error(self, error, *, run_id, **kwargs):
        self._error(run_id, error)

    def on_tool_start(self, serialized, input_str, *, run_id, parent_run_id=None, **kwargs):
        name = serialized.get("name") if isinstance(serialized, dict) else None
        label = name if isinstance(name, str) and name in _TOOL_NAMES else "tool"
        self._start(run_id, parent_run_id, label, "tool")

    def on_tool_end(self, output, *, run_id, **kwargs):
        self._finish(run_id, "failed" if getattr(output, "status", None) == "error" else "ok")

    def on_tool_error(self, error, *, run_id, **kwargs):
        self._error(run_id, error)

    def on_retriever_start(self, serialized, query, *, run_id, parent_run_id=None, **kwargs):
        self._start(run_id, parent_run_id, "retriever", "retriever")

    def on_retriever_end(self, documents, *, run_id, **kwargs):
        self._finish(run_id, "ok")

    def on_retriever_error(self, error, *, run_id, **kwargs):
        self._error(run_id, error)
