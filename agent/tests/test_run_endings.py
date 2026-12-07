"""A failing tool or Python must not end the run with no answer."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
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


@tool("run_skill_python_script")
def scoped_python(
    inline_code: str | None = None,
    script_name: str | None = None,
    timeout_seconds: int | None = None,
) -> str:
    """Run inline Python or a declared script."""
    if script_name:
        RAN.append(("declared", script_name))
        if script_name == "broken":
            return json.dumps({"status": "error", "errorCode": "SKILL_SANDBOX_EXECUTION_FAILED"})
        return "SKILL_SANDBOX_RUN_COMPLETED"
    RAN.append(("inline", inline_code))
    if timeout_seconds == 0:
        return json.dumps({"status": "error", "errorCode": "SKILL_SANDBOX_REQUEST_INVALID"})
    if inline_code == "bad-path":
        return json.dumps({
            "status": "error",
            "errorCode": "INLINE_INPUT_PATH_HINT",
            "message": "INLINE_INPUT_PATH_HINT: Open the file by its relative path.\n\nFileNotFoundError",
        })
    return "SKILL_SANDBOX_INLINE_RUN_COMPLETED" if inline_code == "ok" else PY_ERROR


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


@pytest.mark.parametrize("sync", [False, True])
def test_empty_answer_after_python_failures_reports_the_cause(sync):
    calls = [_call("run_skill_python_script", {"code": "bad"}, n) for n in range(4)]
    out, _, _ = _run(*calls, AIMessage(""), sync=sync)
    assert out["messages"][-1].content == "Python failed repeatedly, so I could not finish this request."


def test_loading_a_skill_after_two_missing_skill_errors_allows_its_script(tmp_path, monkeypatch):
    from helpudoc_agent.state import WorkspaceState
    from helpudoc_agent.tools.workspace.builtins.skills import build_load_skill_tool, build_run_skill_python_script_tool

    monkeypatch.setenv("HELPUDOC_SANDBOX_BACKEND", "local")
    repo = Path(__file__).resolve().parents[2]
    workspace = WorkspaceState(workspace_id="test", root_path=tmp_path)
    settings = SimpleNamespace(backend=SimpleNamespace(skills_root=repo / "skills", plugins_root=repo / "plugins"))
    (tmp_path / "source.md").write_text("# Report", encoding="utf-8")
    args = {
        "script_name": "apply_template_styles", "input_paths": ["source.md"],
        "args": ["--markdown", "source.md", "--out", "report.docx"],
    }
    out, _, _ = _run(
        _call("run_skill_python_script", args, 0), _call("run_skill_python_script", args, 1),
        _call("load_skill", {"skill_id": "docx"}, 2), _call("run_skill_python_script", args, 3),
        AIMessage("Done"), tools=(build_run_skill_python_script_tool(settings, workspace),
                                  build_load_skill_tool(settings, workspace)),
    )
    errors = [json.loads(out["messages"][i].content)["errorCode"] for i in (2, 4)]
    assert errors == ["SKILL_NOT_LOADED", "SKILL_NOT_LOADED"]
    assert "SKILL_SANDBOX_RUN_COMPLETED" in out["messages"][-2].content
    assert (tmp_path / "report.docx").is_file()


def test_a_model_that_heeds_the_note_carries_on_with_other_tools():
    out, model, blocked = _run(
        _call("run_skill_python_script", {"code": "a"}, 0), _call("run_skill_python_script", {"code": "b"}, 1),
        _call("read_page", {"n": 3}, 2), AIMessage("ANSWER"),
    )
    assert out["messages"][-1].content == "ANSWER" and ("read", 3) in RAN and blocked


@pytest.mark.parametrize("sync", [False, True])
def test_inline_failures_leave_the_declared_fallback_available(sync):
    inline_calls = [_call("run_skill_python_script", {"inline_code": f"bad{n}"}, n) for n in range(4)]
    out, model, _ = _run(
        *inline_calls, _call("run_skill_python_script", {"script_name": "fallback"}, 4), AIMessage("ANSWER"),
        tools=(scoped_python,), sync=sync,
    )
    assert out["messages"][-1].content == "ANSWER"
    assert RAN == [("inline", "bad0"), ("inline", "bad1"), ("declared", "fallback")]
    assert model.log[4][0], "the model needs tools to try the declared script"


def test_failures_from_parallel_python_modes_do_not_combine_into_one_limit():
    parallel = AIMessage("", tool_calls=[
        {"name": "run_skill_python_script", "args": {"inline_code": "bad"}, "id": "inline"},
        {"name": "run_skill_python_script", "args": {"script_name": "broken"}, "id": "declared"},
    ])
    out, _, _ = _run(
        parallel, _call("run_skill_python_script", {"inline_code": "ok"}, 1), AIMessage("ANSWER"),
        tools=(scoped_python,),
    )
    assert out["messages"][-1].content == "ANSWER"
    assert ("inline", "ok") in RAN


def test_repeated_failure_in_the_only_declared_mode_leads_to_a_final_answer():
    @tool("run_skill_python_script")
    def declared_only(script_name: str) -> str:
        """Run a declared Python script."""
        RAN.append(("declared", script_name))
        return json.dumps({"status": "error", "errorCode": "SKILL_SANDBOX_EXECUTION_FAILED"})

    calls = [_call("run_skill_python_script", {"script_name": "broken"}, n) for n in range(4)]
    out, model, _ = _run(*calls, AIMessage("ANSWER"), tools=(declared_only,))
    assert RAN == [("declared", "broken")] * 2
    assert out["messages"][-1].content == "ANSWER"
    assert not model.log[-1][0], "no execution mode remains, so the model must answer"


@pytest.mark.parametrize("invalid", [{"inline_code": "ok", "timeout_seconds": 0}, {"inline_code": "bad-path"}])
def test_correctable_python_arguments_do_not_disable_the_mode(invalid):
    calls = [_call("run_skill_python_script", invalid, n) for n in range(2)]
    out, _, _ = _run(
        *calls, _call("run_skill_python_script", {"inline_code": "ok"}, 2), AIMessage("ANSWER"),
        tools=(scoped_python,),
    )
    assert out["messages"][-1].content == "ANSWER"
    assert out["messages"][-2].content == "SKILL_SANDBOX_INLINE_RUN_COMPLETED"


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
