"""Middleware that enforces structured Interaction gate tool calls at runtime."""
from __future__ import annotations

import logging
from typing import Any, Awaitable, Callable

from langchain.agents.middleware.types import AgentMiddleware, AgentState, ModelRequest, ModelResponse, hook_config
from langchain_core.messages import AIMessage, SystemMessage
from langgraph.runtime import Runtime

from helpudoc_agent.message_provenance import interaction_retry_message
from helpudoc_agent.interaction_contract import (
    active_skill_id,
    is_frontend_slides_skill,
    is_frontend_slides_edit_existing_context,
    find_gate_record,
    gate_instruction,
    next_pending_gate,
    normalize_gate_id,
    normalize_skill_id,
    record_gate_source,
    record_gate_violation,
    response_has_valid_interaction_call,
    workflow_interaction_ai_message_for_gate,
)

logger = logging.getLogger(__name__)


def _runtime_context(runtime: Any) -> dict[str, Any] | None:
    context = getattr(runtime, "context", None)
    return context if isinstance(context, dict) else None


def _failed_contract_message(reason: str) -> AIMessage:
    return AIMessage(
        content=(
            "Interaction contract enforcement failed after one correction attempt. "
            f"{reason} The fallback input guard may synthesize an emergency interrupt."
        )
    )


def _synthetic_gate_response(gate: dict[str, Any]) -> ModelResponse:
    return ModelResponse(result=[workflow_interaction_ai_message_for_gate(gate)])


class InteractionContractMiddleware(AgentMiddleware):
    """Require `workflow_action(action='request_user_interaction')` for pending gates."""

    def __init__(self, *, enabled: bool = True) -> None:
        super().__init__()
        self.enabled = enabled

    def before_model(self, state: AgentState, runtime: Runtime) -> dict[str, Any] | None:
        if not self.enabled:
            return None
        context = _runtime_context(runtime)
        if is_frontend_slides_skill(active_skill_id(context)) and is_frontend_slides_edit_existing_context(context):
            return {"messages": [SystemMessage(content=(
                "This turn revises an existing HTML presentation (Mode C). Loading frontend-slides "
                "does not restart creation. Resolve the target from the user's file reference or the "
                "most recent delivered deck in this conversation, then read the current workspace file. "
                "If multiple targets remain plausible, ask only which deck. Preserve its filename, "
                "content, density and chosen design except where the user requests a change. "
                "Do not ask presentation_context, outline_confirmation, style_path_selection or "
                "mood_or_preset_selection again. Apply an explicit style request directly. If the user "
                "asks to compare alternatives, preview those alternatives on existing slide content "
                "and ask only style_preview_selection; selecting a style resumes this revision. "
                "Validate the modified slides and report the changed slides and same artifact path."
            ))]}
        gate = next_pending_gate(context)
        if gate is None:
            return None
        return {"messages": [SystemMessage(content=gate_instruction(gate))]}

    def wrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], ModelResponse],
    ) -> ModelResponse | AIMessage:
        if not self.enabled:
            return handler(request)
        context = _runtime_context(request.runtime)
        gate = next_pending_gate(context)
        if gate is None:
            return handler(request)

        first_response = handler(request)
        valid, reason = response_has_valid_interaction_call(first_response, gate)
        if valid:
            if context is not None:
                record_gate_source(context, gate, source="direct")
            return first_response

        retry_messages = list(request.messages or [])
        retry_messages.append(_failed_contract_message(reason))
        retry_messages.append(interaction_retry_message(gate_instruction(gate, correction=reason)))
        retry_response = handler(request.override(messages=retry_messages))
        valid, retry_reason = response_has_valid_interaction_call(retry_response, gate)
        if valid:
            if context is not None:
                record_gate_source(context, gate, source="corrected")
            return retry_response

        if context is not None:
            record_gate_violation(context, gate, source="failed")
            record_gate_source(context, gate, source="synthetic")
        logger.warning(
            "Interaction contract violation after retry: skill=%s gate=%s reason=%s",
            gate.get("skill_id"),
            gate.get("gate_id"),
            retry_reason or reason,
        )
        # Never execute text or unrelated tool calls from a response that failed
        # the required Interaction contract. The gate payload is already fully
        # declared, so emit the one safe workflow action deterministically.
        return _synthetic_gate_response(gate)

    async def awrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], Awaitable[ModelResponse]],
    ) -> ModelResponse | AIMessage:
        if not self.enabled:
            return await handler(request)
        context = _runtime_context(request.runtime)
        gate = next_pending_gate(context)
        if gate is None:
            return await handler(request)

        first_response = await handler(request)
        valid, reason = response_has_valid_interaction_call(first_response, gate)
        if valid:
            if context is not None:
                record_gate_source(context, gate, source="direct")
            return first_response

        retry_messages = list(request.messages or [])
        retry_messages.append(_failed_contract_message(reason))
        retry_messages.append(interaction_retry_message(gate_instruction(gate, correction=reason)))
        retry_response = await handler(request.override(messages=retry_messages))
        valid, retry_reason = response_has_valid_interaction_call(retry_response, gate)
        if valid:
            if context is not None:
                record_gate_source(context, gate, source="corrected")
            return retry_response

        if context is not None:
            record_gate_violation(context, gate, source="failed")
            record_gate_source(context, gate, source="synthetic")
        logger.warning(
            "Interaction contract violation after retry: skill=%s gate=%s reason=%s",
            gate.get("skill_id"),
            gate.get("gate_id"),
            retry_reason or reason,
        )
        return _synthetic_gate_response(gate)

    @hook_config(can_jump_to=["model"])
    def after_model(self, state: AgentState, runtime: Runtime) -> dict[str, Any] | None:
        if not self.enabled:
            return None
        context = _runtime_context(runtime)
        gate = next_pending_gate(context)
        if gate is None:
            return None
        messages = state.get("messages") or []
        last_ai = next((message for message in reversed(messages) if isinstance(message, AIMessage)), None)
        if last_ai is None:
            return None
        valid, reason = response_has_valid_interaction_call(last_ai, gate)
        if valid:
            return None
        # Do not let prose-only phantom UI be treated as progress. One model-level
        # retry already happened in wrap_model_call; the legacy guard runs after
        # this middleware and may synthesize an emergency interrupt.
        if context is not None:
            record = find_gate_record(
                context,
                skill_id=normalize_skill_id(gate.get("skill_id")),
                gate_id=normalize_gate_id(gate.get("gate_id")),
            )
            if not (isinstance(record, dict) and record.get("source") == "failed"):
                record_gate_violation(context, gate, source="failed")
        return None

    async def aafter_model(self, state: AgentState, runtime: Runtime) -> dict[str, Any] | None:
        return self.after_model(state, runtime)
