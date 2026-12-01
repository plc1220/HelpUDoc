"""A tool that raises returns an error the model can read, instead of failing the run.

LangGraph re-raises any tool exception that is not a ToolException, so one broken tool
call ended the run with no answer: a memory lookup without a user and a code
interpreter timeout. The model now gets a structured error and can answer from what it
has. Interrupts still pass through: an approval or a question must never be swallowed.
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import ToolMessage
from langgraph.errors import GraphBubbleUp

from helpudoc_agent.run_work import PYTHON_MODES, PYTHON_TOOL, python_tool_scope, tool_blocked

logger = logging.getLogger(__name__)

_DETAIL_CHARS = 300


def tool_error_message(name: str, call_id: str, code: str, message: str) -> ToolMessage:
    body = {"status": "error", "tool": name, "errorCode": code, "message": message, "retryable": False}
    return ToolMessage(json.dumps(body, ensure_ascii=False), tool_call_id=call_id, name=name, status="error")


def _blocked(request: Any) -> ToolMessage | None:
    name = str(request.tool_call.get("name") or "")
    scope = python_tool_scope(request.tool_call.get("args") or {}) if name == PYTHON_TOOL else None
    if not tool_blocked(name, scope):
        return None
    if scope is None:
        detail = (
            f"{name} is not available for the rest of this request because it kept failing. Do not call it again."
        )
    else:
        detail = (
            f"{PYTHON_MODES[scope]} is unavailable for the rest of this request because it kept failing. "
            f"Do not call {name} with {scope} again. Try another execution mode if available."
        )
    return tool_error_message(
        name,
        request.tool_call.get("id") or "",
        "TOOL_STOPPED_FOR_THIS_REQUEST",
        f"{detail} Use what you have, or say what is missing.",
    )


def _failed(request: Any, exc: Exception) -> ToolMessage:
    name = str(request.tool_call.get("name") or "tool")
    logger.warning("Tool %s raised %s; returned to the model as an error", name, type(exc).__name__, exc_info=True)
    detail = str(exc).strip()[:_DETAIL_CHARS] or type(exc).__name__
    return tool_error_message(
        name,
        request.tool_call.get("id") or "",
        "TOOL_FAILED",
        f"The {name} tool failed: {detail}. Do not repeat the same call. Use what you have, "
        "try a different tool, or tell the user what could not be done.",
    )


class ToolFailureMiddleware(AgentMiddleware):
    def wrap_tool_call(self, request: Any, handler: Any) -> Any:
        stopped = _blocked(request)
        if stopped is not None:
            return stopped
        try:
            return handler(request)
        except GraphBubbleUp:
            raise
        except Exception as exc:
            return _failed(request, exc)

    async def awrap_tool_call(self, request: Any, handler: Any) -> Any:
        stopped = _blocked(request)
        if stopped is not None:
            return stopped
        try:
            return await handler(request)
        except (GraphBubbleUp, asyncio.CancelledError):
            raise
        except Exception as exc:
            return _failed(request, exc)
