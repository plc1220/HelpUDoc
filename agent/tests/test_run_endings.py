"""A failing tool or Python must not end the run with no answer."""
from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest
from langchain.agents import create_agent
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.tools import tool
from langgraph.checkpoint.memory import MemorySaver
from langgraph.types import interrupt

import helpudoc_agent.middleware.empty_reply as empty_reply
from helpudoc_agent.memory_store import UserScopedStoreBackend
from helpudoc_agent.middleware.tool_failures import ToolFailureMiddleware
from helpudoc_agent.run_work import bind_run_work, tool_blocked

PY_ERROR = json.dumps({"status": "error", "tool": "run_skill_python_script", "errorCode": "INLINE_EXECUTION_LIMIT_REACHED"})
RAN: list = []


@tool
def broken(x: int) -> str:
    """Raises."""
    RAN.append(("broken", x))
    raise RuntimeError("_engine.JSError: InternalError: interrupted")


@tool
def run_skill_python_script(code: str) -> str:
    """Python."""
    RAN.append(("python", code))
    return PY_ERROR


@tool
def read_page(n: int) -> str:
    """Read."""
    RAN.append(("read", n))
    return f"page {n}"


@tool
def ask_user(question: str) -> str:
    """Ask."""
    return str(interrupt({"question": question}))


def _call(name, args, n=0):
    return AIMessage("", tool_calls=[{"name": name, "args": args, "id": f"c{n}"}])


class Scripted(BaseChatModel):
    replies: list
    log: list = []

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def bind_tools(self, tools, **kwargs: Any):
        return self.bind(n_tools=len(tools))

    def _generate(self, messages, stop=None, run_manager=None, **kwargs: Any) -> ChatResult:
        self.log.append((kwargs.get("n_tools"), list(messages)))
        reply = self.replies[min(len(self.log) - 1, len(self.replies) - 1)]
        return ChatResult(generations=[ChatGeneration(message=reply.model_copy(deep=True))])


def _run(*replies, tools=(broken, run_skill_python_script, read_page), sync=False):
    RAN.clear()
    model = Scripted(replies=list(replies), log=[])
    agent = create_agent(
        model=model, tools=list(tools), checkpointer=MemorySaver(),
        middleware=[empty_reply.EmptyReplyMiddleware(), ToolFailureMiddleware()],
    )
    config = {"recursion_limit": 300, "configurable": {"thread_id": "t"}}

    async def go():
        bind_run_work()
        start = {"messages": [HumanMessage("q")]}
        out = agent.invoke(start, config) if sync else await agent.ainvoke(start, config)
        return out, tool_blocked("run_skill_python_script")

    out, blocked = asyncio.run(go())
    return out, model, blocked


@pytest.mark.parametrize("sync", [False, True])
def test_a_tool_that_raises_is_an_error_the_model_reads(sync):
    out, model, _ = _run(_call("broken", {"x": 1}), AIMessage("ANSWER"), sync=sync)
    assert out["messages"][-1].content == "ANSWER"
    error = json.loads(out["messages"][2].content)
    assert error["status"] == "error" and error["errorCode"] == "TOOL_FAILED" and "interrupted" in error["message"]


def test_python_is_switched_off_after_two_failures_and_the_model_answers():
    calls = [_call("run_skill_python_script", {"code": f"x{n}"}, n) for n in range(6)]
    out, model, blocked = _run(*calls, AIMessage("ANSWER"))
    assert out["messages"][-1].content == "ANSWER" and blocked
    assert [name for name, _ in RAN] == ["python", "python"], "no sandbox run after Python is off"
    notes = [str(m[1][-1].content) for m in model.log]
    assert any("Python failed 2 times in a row" in n for n in notes)
    assert not model.log[-1][0], "the final answer is asked for without tools"
    assert model.log[0][0] and model.log[3][0], "tools stay until Python keeps failing"


def test_a_model_that_heeds_the_note_carries_on_with_other_tools():
    out, model, blocked = _run(
        _call("run_skill_python_script", {"code": "a"}, 0), _call("run_skill_python_script", {"code": "b"}, 1),
        _call("read_page", {"n": 3}, 2), AIMessage("ANSWER"),
    )
    assert out["messages"][-1].content == "ANSWER" and ("read", 3) in RAN and blocked


def test_one_python_failure_then_success_does_not_switch_it_off():
    @tool
    def run_skill_python_script(code: str) -> str:  # noqa: F811 - a working sandbox
        """Python."""
        return PY_ERROR if code == "bad" else "SKILL_SANDBOX_INLINE_RUN_COMPLETED"

    out, model, blocked = _run(
        _call("run_skill_python_script", {"code": "bad"}, 0), _call("run_skill_python_script", {"code": "ok"}, 1),
        _call("run_skill_python_script", {"code": "bad"}, 2), AIMessage("ANSWER"),
        tools=(run_skill_python_script,),
    )
    assert not blocked and out["messages"][-1].content == "ANSWER"


def test_blocking_lasts_for_one_run_only():
    _, _, blocked = _run(*[_call("run_skill_python_script", {"code": "x"}, n) for n in range(3)], AIMessage("A"))

    async def next_run():
        bind_run_work()
        return tool_blocked("run_skill_python_script")

    assert blocked and not asyncio.run(next_run())


def test_an_approval_still_pauses_the_run():
    RAN.clear()
    model = Scripted(replies=[_call("ask_user", {"question": "which file?"}), AIMessage("ANSWER")], log=[])
    agent = create_agent(model=model, tools=[ask_user], checkpointer=MemorySaver(),
                         middleware=[empty_reply.EmptyReplyMiddleware(), ToolFailureMiddleware()])
    out = agent.invoke({"messages": [HumanMessage("q")]}, {"configurable": {"thread_id": "i"}})
    assert out.get("__interrupt__"), "an interrupt must pass through the guard"


class _Runtime:
    def __init__(self, context):
        self.context = context


def test_memory_listing_without_a_user_shows_nothing_but_reads_still_fail():
    from langgraph.store.memory import InMemoryStore

    store = InMemoryStore()
    known = UserScopedStoreBackend(_Runtime({"user_id": "u1"}), store=store)
    nobody = UserScopedStoreBackend(_Runtime({}), store=store)
    known.write("/notes.md", "secret of u1")
    assert nobody.glob("*").matches == [] and nobody.ls("/").entries == [] and nobody.grep("secret").matches == []
    with pytest.raises(ValueError):
        nobody.read("/notes.md")
    with pytest.raises(ValueError):
        nobody.write("/x.md", "x")
    assert any("notes.md" in str(m) for m in known.glob("*").matches or [])
