import json
import sys
from types import ModuleType, SimpleNamespace
from pathlib import Path

import pytest
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessageChunk
from langchain_core.outputs import ChatGenerationChunk
from fastapi.testclient import TestClient
from langgraph.types import Command

# Ensure the repository root (which contains the `agent` package) is importable.
CURRENT_DIR = Path(__file__).resolve().parent.parent
if str(CURRENT_DIR) not in sys.path:
    sys.path.insert(0, str(CURRENT_DIR))

AGENT_DIR = CURRENT_DIR / "agent"
if str(AGENT_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_DIR))

# Workspace root must stay inside the repo for local/dev validation in configuration.
AGENT_MAIN_TEST_WORKSPACE = CURRENT_DIR / "backend" / "workspaces" / ".pytest-agent-main"


class SettingsStub:
    """Minimal settings object used by the FastAPI app during tests."""

    mcp_servers = {}
    tools = {}
    backend = SimpleNamespace(
        workspace_root=AGENT_MAIN_TEST_WORKSPACE,
        skills_root=None,
    )

    def list_agents(self):
        return []


class PromptStoreStub:  # pragma: no cover - simple placeholder
    def __init__(self):
        self.loaded = []


class SourceTrackerStub:
    instance = None

    def __init__(self):
        self.reset_workspaces = []
        SourceTrackerStub.instance = self

    def reset(self, workspace_state):
        self.reset_workspaces.append(workspace_state)


class GeminiClientManagerStub:  # pragma: no cover - placeholder for dependency
    def __init__(self, *_, **__):
        pass


class ToolFactoryStub:  # pragma: no cover - placeholder for dependency
    def __init__(self, *_, **__):
        pass


class RegistryStub:
    instance = None

    def __init__(self, *_, **__):
        self.runtimes = {}
        RegistryStub.instance = self

    def set_runtime(self, agent_name: str, workspace_id: str, runtime):
        self.runtimes[(agent_name, workspace_id)] = runtime

    def _resolve_mode(self, agent_name: str) -> str:
        return agent_name

    async def get_or_create(self, agent_name: str, workspace_id: str, initial_context=None):
        key = (agent_name, workspace_id)
        if key not in self.runtimes:
            raise ValueError(f"Unknown runtime for {agent_name}/{workspace_id}")
        return self.runtimes[key]


class DummyRuntime:
    def __init__(self, workspace_id: str, agent):
        self.agent = agent
        self.agent_name = "test-agent"
        self.workspace_state = SimpleNamespace(workspace_id=workspace_id, root_path=AGENT_MAIN_TEST_WORKSPACE / workspace_id, context={})


class StreamingAgent:
    def __init__(self, messages):
        self._messages = messages

    async def astream_events(self, *_args, **_kwargs):
        accumulated = ""
        for message in self._messages:
            accumulated += message
            yield {
                "event": "on_chat_model_stream",
                "name": "test-model",
                "run_id": "model-run",
                "data": {"chunk": {"role": "assistant", "content": message}},
            }
        yield {
            "event": "on_chain_end",
            "name": "agent",
            "run_id": "agent-run",
            "data": {"output": {"messages": [{"role": "assistant", "content": accumulated}]}},
        }

    async def ainvoke(self, *_args, **_kwargs):
        return {
            "messages": [
                {"role": "assistant", "content": "".join(self._messages)}
            ]
        }


class RecordingStreamingAgent(StreamingAgent):
    def __init__(self, messages):
        super().__init__(messages)
        self.stream_inputs = []

    async def astream_events(self, *args, **kwargs):
        self.stream_inputs.append((args, kwargs))
        async for chunk in super().astream_events(*args, **kwargs):
            yield chunk


class V3MessageStreamingAgent:
    async def astream_events(self, *_args, **_kwargs):
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "model-run",
            "data": {"chunk": {"role": "assistant", "content": "Hel"}},
        }
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "model-run",
            "data": {"chunk": {"role": "assistant", "content": "lo"}},
        }


class V3ProtocolMarkdownStreamingAgent:
    async def astream_events(self, *_args, **_kwargs):
        markdown = (
            "## Monthly Sales\n\n"
            "| Month | Sales |\n"
            "| :---- | ----: |\n"
            "| March | $574,874 |\n\n"
            "- **Peak month:** March\n"
        )
        streamed_markdown = markdown[: markdown.index("month:**")]
        metadata = {"langgraph_node": "agent", "run_id": "model-run"}
        protocol_events = [
            {"event": "message-start", "role": "ai", "id": "message-1"},
            {
                "event": "content-block-start",
                "index": 0,
                "content": {"type": "text", "text": ""},
            },
            {
                "event": "content-block-delta",
                "index": 0,
                "delta": {"type": "text-delta", "text": streamed_markdown[:45]},
            },
            {
                "event": "content-block-delta",
                "index": 0,
                "delta": {"type": "text-delta", "text": streamed_markdown[45:]},
            },
            {
                "event": "content-block-finish",
                "index": 0,
                "content": {"type": "text", "text": markdown},
            },
            {"event": "message-finish"},
        ]
        for seq, payload in enumerate(protocol_events, start=1):
            yield {
                "type": "event",
                "seq": seq,
                "method": "messages",
                "params": {
                    "namespace": [],
                    "timestamp": seq,
                    "data": (payload, metadata),
                },
            }


class V3HumanMessageTupleStreamingAgent:
    async def astream_events(self, *_args, **_kwargs):
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "model-run",
            "data": {"chunk": {"role": "assistant", "content": "Working on style previews."}},
        }
        yield {
            "event": "messages",
            "name": "ImplicitInputGuardMiddleware.after_model",
            "run_id": "human-message-run",
            "data": (
                SimpleNamespace(
                    type="human",
                    content="[Clarification response — continue the 'frontend-slides' skill from where you left off.]\n{\"answersByQuestionId\":{\"presentation_goal\":\"Pitch deck\"}}",
                ),
                {"langgraph_node": "ImplicitInputGuardMiddleware.after_model"},
            ),
        }
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "model-run",
            "data": {"chunk": {"role": "assistant", "content": " Done."}},
        }


class V3InterruptStreamingAgent:
    async def astream_events(self, *_args, **_kwargs):
        yield {
            "event": "on_chain_stream",
            "name": "agent",
            "run_id": "agent-run",
            "data": {
                "__interrupt__": [
                    SimpleNamespace(
                        value={
                            "kind": "clarification",
                            "title": "Need detail",
                            "description": "Pick a direction.",
                            "step_index": 0,
                            "step_count": 1,
                        },
                        id="interrupt-123",
                    )
                ]
            },
        }


class V3ContentBlockInterruptStreamingAgent:
    async def astream_events(self, *_args, **_kwargs):
        metadata = {"ls_provider": "google_genai"}
        yield (
            {
                "event": "content-block-start",
                "index": 0,
                "content": {
                    "type": "tool_call",
                    "id": "clarify-1",
                    "name": "request_clarification",
                    "args": {},
                },
            },
            metadata,
        )
        yield (
            {
                "event": "content-block-finish",
                "index": 0,
                "content": {
                    "type": "tool_call",
                    "id": "clarify-1",
                    "name": "request_clarification",
                    "args": {
                        "title": "Presentation Context",
                        "questions_json": [
                            {
                                "header": "Purpose",
                                "question": "What is this presentation for?",
                                "options": [
                                    {"label": "Pitch deck", "value": "Pitch deck"},
                                ],
                            }
                        ],
                        "allow_freeform": False,
                        "context_json": {"skill": "frontend-slides"},
                    },
                },
            },
            metadata,
        )


class V3ToolStreamingAgent:
    async def astream_events(self, *_args, **_kwargs):
        yield {
            "event": "on_tool_start",
            "name": "read_file",
            "run_id": "tool-run",
            "data": {"input": {"path": "README.md"}},
        }
        yield {
            "event": "on_custom_event",
            "name": "tool_artifacts",
            "run_id": "tool-run",
            "data": {"files": [{"path": "README.md", "mimeType": "text/markdown"}]},
        }
        yield {
            "event": "on_tool_end",
            "name": "read_file",
            "run_id": "tool-run",
            "data": {"output": "Read README.md"},
        }
        yield {
            "event": "on_custom_event",
            "name": "dashboard_artifact",
            "run_id": "tool-run",
            "data": {
                "dashboardPath": "reports/dashboard.html",
                "status": "ready",
                "title": "Dashboard",
            },
        }
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "model-run",
            "data": {"chunk": "Done"},
        }


class V3ToolErrorInterruptStreamingAgent:
    async def astream_events(self, *_args, **_kwargs):
        yield {
            "event": "on_tool_start",
            "name": "request_plan_approval",
            "run_id": "approval-tool-run",
            "data": {"input": {"plan_title": "Checkpoint-safe plan"}},
        }
        yield {
            "event": "on_tool_error",
            "name": "request_plan_approval",
            "run_id": "approval-tool-run",
            "data": {
                "output": (
                    "Interrupt(value={'kind': 'approval', 'title': 'Review plan', "
                    "'description': 'Approve before execution.', 'step_index': 0, "
                    "'step_count': 1}, id='approval-interrupt-123')"
                )
            },
        }


class ResumeCheckpointAgent:
    def __init__(self, pending_interrupt_id: str):
        self.pending_interrupt_id = pending_interrupt_id
        self.stream_inputs = []

    async def aget_state(self, config, subgraphs=False):
        return SimpleNamespace(
            interrupts=(SimpleNamespace(id=self.pending_interrupt_id),),
            tasks=(),
            config=config,
        )

    async def astream_events(self, agent_input, *_args, **_kwargs):
        self.stream_inputs.append(agent_input)
        yield {
            "event": "on_tool_start",
            "name": "request_plan_approval",
            "run_id": "approval-resume-tool-run",
            "data": {"input": {}},
        }
        yield {
            "event": "on_tool_end",
            "name": "request_plan_approval",
            "run_id": "approval-resume-tool-run",
            "data": {"output": "PLAN_APPROVAL_RECORDED\nPlan decision has been applied."},
        }
        yield {
            "event": "on_chat_model_stream", "name": "stub-model", "run_id": "approval-resume-response",
            "data": {"chunk": {"role": "assistant", "content": "Plan approval recorded. Ready for the next step."}},
        }


class AsyncInvokeAgent:
    def __init__(self, reply):
        self._reply = reply

    async def ainvoke(self, *_args, **_kwargs):
        return self._reply


def _collect_stream_payloads(response):
    payloads = []
    for line in response.iter_lines():
        if not line:
            continue
        if isinstance(line, bytes):
            line = line.decode("utf-8")
        payloads.append(json.loads(line))
    return payloads


def test_host_datetime_context_is_injected_as_system_message(client_with_stubs):
    client_with_stubs
    import helpudoc_agent.app as app_module

    payload = [{"role": "user", "content": "What is today's date?"}]

    app_module._inject_host_datetime_context(payload)

    assert payload[0]["role"] == "system"
    assert "[Host time]" in payload[0]["content"]
    assert "Authoritative local date:" in payload[0]["content"]
    assert payload[1]["role"] == "user"
    assert "What is today's date?" in payload[1]["content"]


def test_tagged_file_tool_restriction_decider_removed(client_with_stubs):
    client_with_stubs
    import helpudoc_agent.app as app_module

    assert not hasattr(app_module, "_should_force_tagged_files_rag_only")


def _install_dependency_stubs():
    """Install lightweight stand-ins for heavy optional dependencies."""

    def _ensure_module(name: str) -> ModuleType:
        module = ModuleType(name)
        module.__dict__.setdefault("__path__", [])
        sys.modules[name] = module
        return module

    if "deepagents" not in sys.modules:
        deepagents = _ensure_module("deepagents")

        class _DummyAgent:
            def invoke(self, *_args, **_kwargs):
                return {}

            async def astream(self, *_args, **_kwargs):
                if False:  # pragma: no cover - keeps generator async
                    yield None

        def _create_deep_agent(*_args, **_kwargs):
            return _DummyAgent()

        deepagents.create_deep_agent = _create_deep_agent

        backends = ModuleType("deepagents.backends")

        class _FilesystemBackend:
            def __init__(self, *_args, **_kwargs):
                pass

        class _StoreBackend:
            def __init__(self, *_args, **_kwargs):
                pass

        backends.FilesystemBackend = _FilesystemBackend
        backends.StoreBackend = _StoreBackend
        sys.modules["deepagents.backends"] = backends
        deepagents.backends = backends

        backends_utils = ModuleType("deepagents.backends.utils")

        def _create_file_data(content):
            return {"content": [{"text": content}], "modified_at": None}

        def _file_data_to_string(value):
            raw_content = value.get("content") if isinstance(value, dict) else None
            if not isinstance(raw_content, list):
                return ""
            return "\n".join(str(item.get("text", "")) for item in raw_content if isinstance(item, dict))

        backends_utils.create_file_data = _create_file_data
        backends_utils.file_data_to_string = _file_data_to_string
        sys.modules["deepagents.backends.utils"] = backends_utils

        middleware_pkg = ModuleType("deepagents.middleware")
        filesystem_middleware = ModuleType("deepagents.middleware.filesystem")

        class _FilesystemMiddleware:
            def __init__(self, *_args, **_kwargs):
                pass

        filesystem_middleware.FilesystemMiddleware = _FilesystemMiddleware
        sys.modules["deepagents.middleware"] = middleware_pkg
        sys.modules["deepagents.middleware.filesystem"] = filesystem_middleware
        middleware_pkg.filesystem = filesystem_middleware
        deepagents.middleware = middleware_pkg

    if "langchain" not in sys.modules:
        langchain = _ensure_module("langchain")
    else:
        langchain = sys.modules["langchain"]

    if "langchain.chat_models" not in sys.modules:
        chat_models = ModuleType("langchain.chat_models")

        def _init_chat_model(*_args, **_kwargs):
            return object()

        chat_models.init_chat_model = _init_chat_model
        sys.modules["langchain.chat_models"] = chat_models
        langchain.chat_models = chat_models

    if "langchain_core" not in sys.modules:
        langchain_core = _ensure_module("langchain_core")
    else:
        langchain_core = sys.modules["langchain_core"]

    if "langchain_core.callbacks" not in sys.modules:
        callbacks_pkg = ModuleType("langchain_core.callbacks")
        sys.modules["langchain_core.callbacks"] = callbacks_pkg
    else:
        callbacks_pkg = sys.modules["langchain_core.callbacks"]

    if "langchain_core.callbacks.base" not in sys.modules:
        callbacks_base = ModuleType("langchain_core.callbacks.base")

        class _AsyncCallbackHandler:
            async def on_llm_new_token(self, *args, **kwargs):
                return None

            async def on_llm_end(self, *args, **kwargs):
                return None

            async def on_agent_action(self, *args, **kwargs):
                return None

            async def on_tool_start(self, *args, **kwargs):
                return None

            async def on_tool_end(self, *args, **kwargs):
                return None

            async def on_tool_error(self, *args, **kwargs):
                return None

            async def on_custom_event(self, *args, **kwargs):
                return None

        callbacks_base.AsyncCallbackHandler = _AsyncCallbackHandler
        sys.modules["langchain_core.callbacks.base"] = callbacks_base
        callbacks_pkg.base = callbacks_base
    if "langchain_core.tools" not in sys.modules:
        tools_module = ModuleType("langchain_core.tools")

        class _Tool:
            pass

        class _StructuredTool(_Tool):
            pass

        def _tool(fn):
            return fn

        tools_module.Tool = _Tool
        tools_module.StructuredTool = _StructuredTool
        tools_module.tool = _tool
        sys.modules["langchain_core.tools"] = tools_module
        langchain_core.tools = tools_module

    if "langchain_core.messages" not in sys.modules:
        messages_module = ModuleType("langchain_core.messages")

        class _BaseMessage:
            def __init__(self, content="", **kwargs):
                self.content = content
                for key, value in kwargs.items():
                    setattr(self, key, value)

        class _HumanMessage(_BaseMessage):
            pass

        class _AIMessage(_BaseMessage):
            pass

        class _SystemMessage(_BaseMessage):
            pass

        messages_module.AIMessage = _AIMessage
        messages_module.BaseMessage = _BaseMessage
        messages_module.HumanMessage = _HumanMessage
        messages_module.SystemMessage = _SystemMessage
        sys.modules["langchain_core.messages"] = messages_module
        langchain_core.messages = messages_module

    if "langgraph" not in sys.modules:
        langgraph_pkg = _ensure_module("langgraph")
    else:
        langgraph_pkg = sys.modules["langgraph"]

    if "langgraph.types" not in sys.modules:
        langgraph_types = ModuleType("langgraph.types")

        class _Command:
            def __init__(self, *_, **kwargs):
                self.kwargs = kwargs

        langgraph_types.Command = _Command
        sys.modules["langgraph.types"] = langgraph_types
        langgraph_pkg.types = langgraph_types

    if "langgraph.store" not in sys.modules:
        store_pkg = ModuleType("langgraph.store")
        sys.modules["langgraph.store"] = store_pkg
        langgraph_pkg.store = store_pkg
    else:
        store_pkg = sys.modules["langgraph.store"]

    if "langgraph.store.base" not in sys.modules:
        store_base = ModuleType("langgraph.store.base")

        class _BaseStore:
            pass

        class _Item:
            def __init__(self, value=None, **kwargs):
                self.value = value or {}
                for key, item_value in kwargs.items():
                    setattr(self, key, item_value)

        store_base.BaseStore = _BaseStore
        store_base.Item = _Item
        sys.modules["langgraph.store.base"] = store_base
        store_pkg.base = store_base

    if "langgraph.store.memory" not in sys.modules:
        store_memory = ModuleType("langgraph.store.memory")

        class _InMemoryStore:
            pass

        store_memory.InMemoryStore = _InMemoryStore
        sys.modules["langgraph.store.memory"] = store_memory
        store_pkg.memory = store_memory

    if "langgraph.errors" not in sys.modules:
        langgraph_errors = ModuleType("langgraph.errors")

        class _GraphInterrupt(Exception):
            pass

        class _GraphRecursionError(RecursionError):
            pass

        langgraph_errors.GraphInterrupt = _GraphInterrupt
        langgraph_errors.GraphRecursionError = _GraphRecursionError
        sys.modules["langgraph.errors"] = langgraph_errors
        langgraph_pkg.errors = langgraph_errors

    if "vertexai" not in sys.modules:
        vertexai = ModuleType("vertexai")

        def _init(*_args, **_kwargs):
            return None

        vertexai.init = _init
        sys.modules["vertexai"] = vertexai

    if "google" not in sys.modules:
        google_pkg = _ensure_module("google")
    else:
        google_pkg = sys.modules["google"]

    if "google.genai" not in sys.modules:
        genai = ModuleType("google.genai")
        genai_types = ModuleType("google.genai.types")

        class _Client:
            def __init__(self, *_, **__):
                pass

        class _Part:
            @staticmethod
            def from_bytes(*_args, **_kwargs):
                return {"kind": "bytes"}

        class _GenerateContentConfig:
            def __init__(self, *_, **__):
                pass

        genai.Client = _Client
        genai.types = genai_types
        genai_types.Part = _Part
        genai_types.GenerateContentConfig = _GenerateContentConfig
        sys.modules["google.genai"] = genai
        sys.modules["google.genai.types"] = genai_types
        google_pkg.genai = genai

    if "redis" not in sys.modules:
        redis_pkg = _ensure_module("redis")
    else:
        redis_pkg = sys.modules["redis"]

    if "redis.asyncio" not in sys.modules:
        redis_asyncio = ModuleType("redis.asyncio")

        class _Redis:  # pragma: no cover - placeholder
            def __init__(self, *_, **__):
                pass

        redis_asyncio.Redis = _Redis
        sys.modules["redis.asyncio"] = redis_asyncio
        redis_pkg.asyncio = redis_asyncio


@pytest.fixture
def client_with_stubs(monkeypatch):
    module_names = [
        "agent.main",
        "helpudoc_agent.app",
        "helpudoc_agent.api",
        "helpudoc_agent.api.app",
        "helpudoc_agent.runtime",
        "helpudoc_agent.runtime.agent_registry",
        "helpudoc_agent.tools_and_schemas",
    ]
    saved_modules = {name: sys.modules.pop(name, None) for name in module_names}
    client = None
    try:
        _install_dependency_stubs()
        runtime_pkg = ModuleType("helpudoc_agent.runtime")
        runtime_pkg.__path__ = []
        sys.modules["helpudoc_agent.runtime"] = runtime_pkg

        agent_registry_stub = ModuleType("helpudoc_agent.runtime.agent_registry")
        agent_registry_stub.AgentRegistry = RegistryStub
        agent_registry_stub.ZENOVA_IMAGE_MODE = "qwen-image-2.1"
        sys.modules["helpudoc_agent.runtime.agent_registry"] = agent_registry_stub

        tools_stub = ModuleType("helpudoc_agent.tools_and_schemas")
        tools_stub.ToolFactory = ToolFactoryStub
        tools_stub.GeminiClientManager = GeminiClientManagerStub
        sys.modules["helpudoc_agent.tools_and_schemas"] = tools_stub

        import helpudoc_agent.api.app as api_app_module

        # Reset singleton references for each test run.
        RegistryStub.instance = None
        SourceTrackerStub.instance = None

        monkeypatch.setattr(api_app_module, "load_settings", lambda *_args, **_kwargs: SettingsStub())
        monkeypatch.setattr(api_app_module, "SourceTracker", SourceTrackerStub)
        monkeypatch.setattr(api_app_module, "GeminiClientManager", GeminiClientManagerStub)
        monkeypatch.setattr(api_app_module, "ToolFactory", ToolFactoryStub)
        monkeypatch.setattr(api_app_module, "AgentRegistry", RegistryStub)
        monkeypatch.setattr(
            api_app_module,
            "build_dependency_diagnostic",
            lambda: {
                "document_inspection": True,
                "knowledge_navigation": True,
                "officecli": {
                    "ready": True,
                    "version": "1.0.143",
                    "binary_sha256": "test",
                },
            },
        )

        import helpudoc_agent.app as _app_shim  # noqa: F401 — ensure shim loads after api stubs

        import agent.main as agent_main

        client = TestClient(agent_main.app)
        registry = RegistryStub.instance
        source_tracker = SourceTrackerStub.instance
        assert registry is not None, "Registry stub was not initialized"
        assert source_tracker is not None, "Source tracker stub was not initialized"

        yield client, registry, source_tracker
    finally:
        if client is not None:
            client.close()
        sys.modules.pop("helpudoc_agent.runtime.agent_registry", None)
        sys.modules.pop("helpudoc_agent.runtime", None)
        sys.modules.pop("helpudoc_agent.tools_and_schemas", None)
        sys.modules.pop("helpudoc_agent.api.app", None)
        sys.modules.pop("helpudoc_agent.api", None)
        sys.modules.pop("helpudoc_agent.app", None)
        for name, module in saved_modules.items():
            if module is not None:
                sys.modules[name] = module
            elif name not in (
                "helpudoc_agent.runtime",
                "helpudoc_agent.runtime.agent_registry",
                "helpudoc_agent.tools_and_schemas",
                "helpudoc_agent.api",
                "helpudoc_agent.api.app",
                "helpudoc_agent.app",
            ):
                sys.modules.pop(name, None)


def test_chat_stream_emits_tokens_and_done(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-123", StreamingAgent(["Hello ", "world!"]))
    registry.set_runtime("research", "workspace-123", runtime)

    payload = {"message": "hi", "history": []}
    with client.stream("POST", "/agents/research/workspace/workspace-123/chat/stream", json=payload) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    assert messages[-1]["type"] == "done"
    assert "".join(m["content"] for m in messages if m["type"] == "token") == "Hello world!"
    assert source_tracker.reset_workspaces == [runtime.workspace_state]


def test_chat_stream_restores_nonempty_user_contents_before_model_call(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    agent = RecordingStreamingAgent(["Continued"])
    runtime = DummyRuntime("workspace-synthetic-resume", agent)
    registry.set_runtime("research", "workspace-synthetic-resume", runtime)

    payload = {
        "message": "Continue after presentation_context with density: Low density / speaker-led",
        "history": [{"role": "assistant", "content": ""}],
        "forceReset": True,
    }
    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-synthetic-resume/chat/stream",
        json=payload,
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    assert messages[-1]["type"] == "done"
    stream_input = agent.stream_inputs[0][0][0]
    model_messages = stream_input["messages"]
    assert all(item.get("content") for item in model_messages)
    assert any(
        item.get("role") == "user" and "Low density / speaker-led" in item.get("content", "")
        for item in model_messages
    )


def test_chat_stream_force_reset_uses_fresh_thread_id(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    agent = RecordingStreamingAgent(["Reset ok"])
    runtime = DummyRuntime("workspace-reset", agent)
    runtime.workspace_state.context["thread_id"] = "test-agent:workspace-reset"
    registry.set_runtime("research", "workspace-reset", runtime)

    payload = {"message": "start over", "history": [], "forceReset": True}
    with client.stream("POST", "/agents/research/workspace/workspace-reset/chat/stream", json=payload) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    assert messages[-1]["type"] == "done"
    assert len(agent.stream_inputs) == 1
    _args, kwargs = agent.stream_inputs[0]
    thread_id = kwargs["config"]["configurable"]["thread_id"]
    assert thread_id.startswith("test-agent:workspace-reset:")
    assert runtime.workspace_state.context["thread_id"] == thread_id
    assert "force-reset" in kwargs["config"]["tags"]


def test_chat_stream_resume_with_run_id_uses_stable_thread_id(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    agent = RecordingStreamingAgent(["Resumed ok"])
    runtime = DummyRuntime("workspace-resume", agent)
    registry.set_runtime("research", "workspace-resume", runtime)

    payload = {
        "message": "",
        "history": [],
        "langfuseTraceContext": {"runId": "run-resume-123"},
    }
    with client.stream("POST", "/agents/research/workspace/workspace-resume/chat/stream", json=payload) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    assert messages[-1]["type"] == "done"
    _args, kwargs = agent.stream_inputs[0]
    assert kwargs["config"]["configurable"]["thread_id"].endswith(":run:run-resume-123")
    assert runtime.workspace_state.context["thread_id"].endswith(":run:run-resume-123")


def test_chat_stream_resume_reuses_run_thread_after_runtime_recreation(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    first_agent = RecordingStreamingAgent(["Paused"])
    first_runtime = DummyRuntime("workspace-recreated", first_agent)
    registry.set_runtime("research", "workspace-recreated", first_runtime)
    trace_context = {"runId": "run-recreated-123"}

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-recreated/chat/stream",
        json={"message": "Need clarification", "history": [], "langfuseTraceContext": trace_context},
    ) as response:
        assert response.status_code == 200
        _collect_stream_payloads(response)

    first_thread_id = first_agent.stream_inputs[0][1]["config"]["configurable"]["thread_id"]

    # Simulate MCP/auth-driven runtime recreation: the new runtime has no
    # in-memory thread context, but the durable run ID remains available.
    second_agent = RecordingStreamingAgent(["Continued"])
    second_runtime = DummyRuntime("workspace-recreated", second_agent)
    registry.set_runtime("research", "workspace-recreated", second_runtime)
    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-recreated/chat/stream/respond",
        json={
            "message": "Clarification answer",
            "answersByQuestionId": {"response": "Use the executive view"},
            "interruptId": "interrupt-clarification-123",
            "langfuseTraceContext": trace_context,
        },
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    second_thread_id = second_agent.stream_inputs[0][1]["config"]["configurable"]["thread_id"]
    resume_command = second_agent.stream_inputs[0][0][0]
    assert isinstance(resume_command, Command)
    assert resume_command.resume == {
        "interrupt-clarification-123": {
            "message": "Clarification answer",
            "selectedChoiceIds": [],
            "selectedValues": [],
            "answersByQuestionId": {"response": "Use the executive view"},
        }
    }
    assert messages[-1]["type"] == "done"
    assert second_thread_id == first_thread_id
    assert second_runtime.workspace_state.context["thread_id"] == first_thread_id


def test_chat_stream_run_id_replaces_stale_runtime_thread(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    agent = RecordingStreamingAgent(["Continued"])
    runtime = DummyRuntime("workspace-stale-thread", agent)
    runtime.workspace_state.context["thread_id"] = "old-task-thread"
    registry.set_runtime("research", "workspace-stale-thread", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-stale-thread/chat/stream",
        json={
            "message": "New task",
            "history": [],
            "langfuseTraceContext": {"runId": "run-new-task"},
        },
    ) as response:
        assert response.status_code == 200
        _collect_stream_payloads(response)

    thread_id = agent.stream_inputs[0][1]["config"]["configurable"]["thread_id"]
    assert thread_id.endswith(":run:run-new-task")
    assert thread_id != "old-task-thread"
    assert runtime.workspace_state.context["thread_id"] == thread_id


def test_chat_stream_returns_error_when_agent_missing(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-abc", agent=None)
    registry.set_runtime("research", "workspace-abc", runtime)

    payload = {"message": "hi"}
    with client.stream("POST", "/agents/research/workspace/workspace-abc/chat/stream", json=payload) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    assert messages == [{"type": "error", "message": "Agent not initialized"}]


def test_chat_stream_preserves_python_stream_error_on_done(client_with_stubs):
    client, registry, _ = client_with_stubs

    class FailingAgent(StreamingAgent):
        async def astream_events(self, *_args, **_kwargs):
            raise RuntimeError("upstream boom")
            yield {}  # pragma: no cover - generator marker

    runtime = DummyRuntime("workspace-stream-error", FailingAgent([]))
    registry.set_runtime("research", "workspace-stream-error", runtime)

    payload = {"message": "hi", "history": []}
    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-stream-error/chat/stream",
        json=payload,
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    errors = [item for item in messages if item["type"] == "error"]
    assert errors and "upstream boom" in errors[0]["message"]
    assert messages[-1]["type"] == "done"
    assert messages[-1]["status"] == "failed"
    assert "upstream boom" in messages[-1]["error"]


def test_chat_stream_preserves_graph_recursion_error_cause(client_with_stubs):
    client, registry, _ = client_with_stubs
    from langgraph.errors import GraphRecursionError

    class RecursionAgent(StreamingAgent):
        async def astream_events(self, *_args, **_kwargs):
            raise GraphRecursionError("Recursion limit of 1000 reached")
            yield {}  # pragma: no cover - generator marker

    runtime = DummyRuntime("workspace-recursion", RecursionAgent([]))
    registry.set_runtime("research", "workspace-recursion", runtime)

    payload = {"message": "hi", "history": []}
    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-recursion/chat/stream",
        json=payload,
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    terminal = messages[-1]
    assert terminal["type"] == "done"
    assert terminal["status"] == "failed"
    assert "recursion limit of 1000" in terminal["error"]
    assert "Recursion limit of 1000 reached" in terminal["error"]


def test_chat_stream_returns_404_for_unknown_agent(client_with_stubs):
    client, registry, _ = client_with_stubs
    payload = {"message": "hi"}
    response = client.post("/agents/ghost/workspace/workspace-999/chat/stream", json=payload)

    assert response.status_code == 404
    assert response.json()["detail"] == "Unknown runtime for ghost/workspace-999"


def test_chat_uses_async_invoke_for_async_only_agents(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-async", AsyncInvokeAgent({"messages": [{"role": "assistant", "content": "ok"}]}))
    registry.set_runtime("research", "workspace-async", runtime)

    response = client.post("/agents/research/workspace/workspace-async/chat", json={"message": "hi"})

    assert response.status_code == 200
    assert response.json()["reply"] == {"messages": [{"role": "assistant", "content": "ok"}]}


def test_format_exception_flattens_exception_groups(client_with_stubs):
    client_with_stubs  # ensure dependency stubs are installed before import

    import helpudoc_agent.app as app_module

    error = ExceptionGroup("unhandled errors in a TaskGroup", [RuntimeError("401 Unauthorized"), ValueError("bad args")])

    assert app_module._format_exception(error) == "401 Unauthorized; bad args"


def test_extract_directive_from_text_supports_use_skill_prefix(client_with_stubs):
    client_with_stubs

    import helpudoc_agent.app as app_module

    directive, prompt = app_module._extract_directive_from_text(
        "Use /skill proposal-writing draft a short proposal for Acme"
    )

    assert directive is not None
    assert directive.kind == "skill"
    assert directive.skillId == "proposal-writing"
    assert prompt == "draft a short proposal for Acme"


def test_extract_directive_from_text_supports_first_line_skill_command(client_with_stubs):
    client_with_stubs

    import helpudoc_agent.app as app_module

    directive, prompt = app_module._extract_directive_from_text(
        "/skill proposal-writing\nDraft a short proposal for Acme.\nFocus on timeline and budget."
    )

    assert directive is not None
    assert directive.kind == "skill"
    assert directive.skillId == "proposal-writing"
    assert prompt == "Draft a short proposal for Acme.\nFocus on timeline and budget."


def test_find_skill_accepts_singular_slide_alias(client_with_stubs, tmp_path):
    client_with_stubs

    from helpudoc_agent.skills_registry import find_skill

    skill_dir = tmp_path / "frontend-slides"
    skill_dir.mkdir()
    (skill_dir / "SKILL.md").write_text(
        "---\nname: frontend-slides\ndescription: Slides\n---\n# Slides skill\n",
        encoding="utf-8",
    )

    skill = find_skill(tmp_path, "frontend-slide")

    assert skill is not None
    assert skill.skill_id == "frontend-slides"


def test_skill_directive_survives_tagged_file_guidance(client_with_stubs, tmp_path):
    client, registry, source_tracker = client_with_stubs
    previous_skills_root = SettingsStub.backend.skills_root
    skill_dir = tmp_path / "frontend-slides"
    skill_dir.mkdir()
    (skill_dir / "SKILL.md").write_text(
        "---\nname: frontend-slides\ndescription: Slides\n---\n# Frontend Slides\nUse request_clarification before generating slides.\n",
        encoding="utf-8",
    )
    SettingsStub.backend.skills_root = tmp_path

    agent = RecordingStreamingAgent(["OK"])
    runtime = DummyRuntime("workspace-skill-tagged", agent)
    registry.set_runtime("research", "workspace-skill-tagged", runtime)

    payload = {
        "message": (
            "<<<HELPUDOC_DIRECTIVE\n"
            "{\"kind\":\"skill\",\"skillId\":\"frontend-slides\"}\n"
            ">>>\n"
            "@Final_Proposal.md\n\nTagged files:\n- Final_Proposal.md\n"
        ),
        "history": [],
        "langfuseTraceContext": {
            "skillId": "frontend-slides",
            "interactionGateState": {
                "completedGateIds": [
                    "presentation_context",
                    "outline_confirmation",
                    "style_preview_selection",
                ]
            },
        },
    }
    try:
        with client.stream("POST", "/agents/research/workspace/workspace-skill-tagged/chat/stream", json=payload) as response:
            assert response.status_code == 200
            messages = _collect_stream_payloads(response)
    finally:
        SettingsStub.backend.skills_root = previous_skills_root

    assert messages[0]["type"] == "policy"
    assert messages[0]["skill"] == "frontend-slides"
    assert agent.stream_inputs
    stream_kwargs = agent.stream_inputs[0][1]
    assert stream_kwargs["version"] == "v3"
    stream_input = agent.stream_inputs[0][0][0]
    user_text = stream_input["messages"][-1]["content"]
    assert "Loaded skill: frontend-slides" in user_text
    assert "Use request_clarification before generating slides." in user_text
    assert "Tagged file guidance:" in user_text


def test_trace_skill_context_loads_skill_for_force_reset_continuation(client_with_stubs, tmp_path):
    client, registry, source_tracker = client_with_stubs
    previous_skills_root = SettingsStub.backend.skills_root
    skill_dir = tmp_path / "frontend-slides"
    skill_dir.mkdir()
    (skill_dir / "SKILL.md").write_text(
        "---\nname: frontend-slides\ndescription: Slides\n---\n# Frontend Slides\nUse workflow_action for Interaction gates.\n",
        encoding="utf-8",
    )
    SettingsStub.backend.skills_root = tmp_path

    agent = RecordingStreamingAgent(["OK"])
    runtime = DummyRuntime("workspace-trace-skill", agent)
    runtime.workspace_state.context["active_skill"] = "stale-skill"
    registry.set_runtime("research", "workspace-trace-skill", runtime)

    payload = {
        "message": "[Clarification response — continue the 'frontend-slides' skill from where you left off.]\nPurpose: Pitch deck",
        "history": [],
        "forceReset": True,
        "langfuseTraceContext": {
            "runId": "run-trace-skill",
            "skillId": "frontend-slides",
            "interactionGateState": {
                "completedGateIds": [
                    "presentation_context",
                    "outline_confirmation",
                    "style_preview_selection",
                ]
            },
        },
    }
    try:
        with client.stream("POST", "/agents/research/workspace/workspace-trace-skill/chat/stream", json=payload) as response:
            assert response.status_code == 200
            messages = _collect_stream_payloads(response)
    finally:
        SettingsStub.backend.skills_root = previous_skills_root

    assert messages[0]["type"] == "policy"
    assert messages[0]["skill"] == "frontend-slides"
    assert agent.stream_inputs
    stream_input = agent.stream_inputs[0][0][0]
    user_text = stream_input["messages"][-1]["content"]
    assert "Loaded skill: frontend-slides" in user_text
    assert "Use workflow_action for Interaction gates." in user_text
    assert "Purpose: Pitch deck" in user_text
    assert runtime.workspace_state.context["active_skill"] == "frontend-slides"
    assert runtime.workspace_state.context["interaction_gate_ledger"][0]["gate_id"] == "presentation_context"


def test_chat_stream_reads_v3_message_chunks(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-v3-message", V3MessageStreamingAgent())
    registry.set_runtime("research", "workspace-v3-message", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-v3-message/chat/stream",
        json={"message": "Say hello", "history": []},
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    token_text = "".join(item.get("content", "") for item in messages if item.get("type") == "token")
    assert token_text == "Hello"
    assert messages[-1]["type"] == "done"


def test_chat_stream_emits_one_markdown_document_for_v3_content_block_lifecycle(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-v3-mixed-markdown", V3ProtocolMarkdownStreamingAgent())
    registry.set_runtime("research", "workspace-v3-mixed-markdown", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-v3-mixed-markdown/chat/stream",
        json={
            "message": "Summarize sales",
            "history": [],
            "langfuseTraceContext": {
                "runId": "run-v3-mixed-markdown",
                "threadId": "thread-v3-mixed-markdown",
            },
        },
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    expected = (
        "## Monthly Sales\n\n"
        "| Month | Sales |\n"
        "| :---- | ----: |\n"
        "| March | $574,874 |\n\n"
        "- **Peak month:** March\n"
    )
    token_text = "".join(item.get("content", "") for item in messages if item.get("type") == "token")
    assert token_text == expected
    assert token_text.count("## Monthly Sales") == 1
    assert messages[-1]["type"] == "done"


def test_chat_stream_suppresses_v3_human_message_tuple_events(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-v3-human-message", V3HumanMessageTupleStreamingAgent())
    registry.set_runtime("research", "workspace-v3-human-message", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-v3-human-message/chat/stream",
        json={"message": "Continue", "history": []},
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    token_text = "".join(item.get("content", "") for item in messages if item.get("type") == "token")
    assert token_text == "Working on style previews. Done."
    assert "HumanMessage" not in token_text
    assert "answersByQuestionId" not in token_text
    assert messages[-1]["type"] == "done"


def test_chat_stream_reads_v3_interrupt_chunks(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-v3-interrupt", V3InterruptStreamingAgent())
    registry.set_runtime("research", "workspace-v3-interrupt", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-v3-interrupt/chat/stream",
        json={"message": "Need clarification", "history": []},
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    interrupt = next(item for item in messages if item.get("type") == "interrupt")
    assert interrupt["kind"] == "clarification"
    assert interrupt["title"] == "Need detail"
    assert interrupt["interruptId"] == "interrupt-123"
    assert messages[-1]["type"] == "done"


def test_chat_stream_reads_v3_content_block_tool_call_interrupt(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-v3-content-block-interrupt", V3ContentBlockInterruptStreamingAgent())
    registry.set_runtime("research", "workspace-v3-content-block-interrupt", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-v3-content-block-interrupt/chat/stream",
        json={"message": "Need clarification", "history": []},
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    interrupt = next(item for item in messages if item.get("type") == "interrupt")
    token_text = "".join(item.get("content", "") for item in messages if item.get("type") == "token")
    assert interrupt["kind"] == "clarification"
    assert interrupt["title"] == "Presentation Context"
    assert interrupt["responseSpec"]["questions"][0]["header"] == "Purpose"
    assert interrupt["displayPayload"]["skill"] == "frontend-slides"
    assert token_text == ""
    assert messages[-1]["type"] == "done"


def test_chat_stream_defers_tool_error_interrupt_until_event_stream_drains(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-v3-tool-error-interrupt", V3ToolErrorInterruptStreamingAgent())
    registry.set_runtime("research", "workspace-v3-tool-error-interrupt", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-v3-tool-error-interrupt/chat/stream",
        json={"message": "Draft a plan", "history": []},
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    interrupts = [item for item in messages if item.get("type") == "interrupt"]
    assert len(interrupts) == 1
    assert interrupts[0]["kind"] == "approval"
    assert interrupts[0]["interruptId"] == "approval-interrupt-123"
    assert messages[-1] == {"type": "done", "status": "interrupted"}


def test_chat_stream_resume_consumes_matching_top_level_interrupt(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    agent = ResumeCheckpointAgent("approval-interrupt-123")
    runtime = DummyRuntime("workspace-resume-approval", agent)
    registry.set_runtime("research", "workspace-resume-approval", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-resume-approval/chat/stream/resume",
        json={
            "decisions": [{"type": "approve"}],
            "interruptId": "approval-interrupt-123",
            "originalPrompt": "Execute the approved plan",
        },
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    consumed = [item for item in messages if item.get("type") == "interaction_consumed"]
    assert consumed == [{"type": "interaction_consumed", "interruptId": "approval-interrupt-123"}]
    assert len(agent.stream_inputs) == 1
    assert isinstance(agent.stream_inputs[0], Command)
    assert agent.stream_inputs[0].resume == {
        "approval-interrupt-123": {"decisions": [{"type": "approve"}]}
    }
    assert messages[-1] == {"type": "done", "status": "completed"}


def test_chat_stream_resume_fails_closed_when_interrupt_is_missing(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    agent = ResumeCheckpointAgent("different-interrupt")
    runtime = DummyRuntime("workspace-resume-missing-approval", agent)
    registry.set_runtime("research", "workspace-resume-missing-approval", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-resume-missing-approval/chat/stream/resume",
        json={
            "decisions": [{"type": "approve"}],
            "interruptId": "approval-interrupt-123",
            "originalPrompt": "Execute the approved plan",
        },
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    contract_error = next(item for item in messages if item.get("type") == "contract_error")
    assert "could not be matched to a pending approval checkpoint" in contract_error["message"]
    assert agent.stream_inputs == []
    assert messages[-1] == {"type": "done", "status": "failed"}


def test_chat_stream_maps_v3_tool_and_custom_events(client_with_stubs):
    client, registry, source_tracker = client_with_stubs
    runtime = DummyRuntime("workspace-v3-tool", V3ToolStreamingAgent())
    registry.set_runtime("research", "workspace-v3-tool", runtime)

    with client.stream(
        "POST",
        "/agents/research/workspace/workspace-v3-tool/chat/stream",
        json={"message": "Use a tool", "history": []},
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)

    tool_start = next(item for item in messages if item.get("type") == "tool_start")
    tool_end = next(item for item in messages if item.get("type") == "tool_end")
    dashboard = next(item for item in messages if item.get("type") == "dashboard_artifact")
    assert tool_start["name"] == "read_file"
    assert "README.md" in tool_start["content"]
    assert tool_end["name"] == "read_file"
    assert tool_end["outputFiles"] == [{"path": "README.md", "mimeType": "text/markdown"}]
    assert dashboard["dashboardArtifact"]["dashboardPath"] == "reports/dashboard.html"
    assert "".join(item.get("content", "") for item in messages if item.get("type") == "token") == "Done"
    assert messages[-1]["type"] == "done"


def test_extract_directive_from_text_supports_use_mcp_prefix(client_with_stubs):
    client_with_stubs

    import helpudoc_agent.app as app_module

    directive, prompt = app_module._extract_directive_from_text(
        "Please use /mcp aws-knowledge find the latest AWS Bedrock guidance"
    )

    assert directive is not None
    assert directive.kind == "mcp"
    assert directive.serverId == "aws-knowledge"
    assert prompt == "find the latest AWS Bedrock guidance"


def test_append_tagged_file_guidance_warns_for_html(client_with_stubs):
    client_with_stubs

    import helpudoc_agent.app as app_module

    prompt = "Use /skill data/dashboard\n\nTagged files:\n- reports/order_cancellations_analysis.html\n- datasets/order_cancellations_6m.parquet"
    guided = app_module._append_tagged_file_guidance(
        prompt,
        ["reports/order_cancellations_analysis.html", "datasets/order_cancellations_6m.parquet"],
    )

    assert "Tagged file guidance:" in guided
    assert "Do not read an entire report HTML" in guided


def test_append_tagged_file_guidance_uses_agentic_document_inspection(client_with_stubs):
    client_with_stubs

    import helpudoc_agent.app as app_module

    guided = app_module._append_tagged_file_guidance(
        "Compare the tagged files.",
        ["reports/policy.pdf", "models/forecast.xlsx"],
    )

    assert "Work from the original tagged file on demand" in guided
    assert "Use search_document" in guided
    assert "Use inspect_document for bounded follow-up reads" in guided
    assert "there is no background processing step to wait for" in guided


def test_build_dashboard_runtime_guidance_prefers_tagged_local_dataset(client_with_stubs):
    client_with_stubs

    import helpudoc_agent.app as app_module

    guidance = app_module._build_dashboard_runtime_guidance(
        "Use /skill data/dashboard\n\nTagged files:\n- datasets/cancellations_6m_v2.parquet\n"
    )

    assert "Tagged local dataset(s): datasets/cancellations_6m_v2.parquet" in guidance
    assert "Before request_plan_approval" in guidance
    assert "Generate 3 to 5 approved charts only" in guidance


def test_extract_html_outline_from_path_strips_markup(client_with_stubs, tmp_path):
    client_with_stubs

    import helpudoc_agent.app as app_module

    html_path = tmp_path / "report.html"
    html_path.write_text(
        """
        <html>
          <head>
            <title>Order Cancellation Story</title>
            <style>.hidden { display:none; }</style>
            <script>console.log('ignore me');</script>
          </head>
          <body>
            <h1>Main Heading</h1>
            <h2>Drivers</h2>
            <p>Cancellation rates rose in Spain and Belgium.</p>
            <p>Mobile web contributed disproportionate losses.</p>
          </body>
        </html>
        """,
        encoding="utf-8",
    )

    outline = app_module._extract_html_outline_from_path(html_path, max_chars=400)
    assert outline is not None
    assert "TITLE: Order Cancellation Story" in outline
    assert "Main Heading" in outline
    assert "Drivers" in outline
    assert "Cancellation rates rose in Spain and Belgium." in outline
    assert "console.log" not in outline
    assert ".hidden" not in outline


def test_skill_contract_endpoint_reports_loaded_dashboard_policy(monkeypatch, tmp_path):
    module_names = [
        "agent.main",
        "helpudoc_agent.app",
        "helpudoc_agent.api",
        "helpudoc_agent.api.app",
        "helpudoc_agent.runtime",
        "helpudoc_agent.runtime.agent_registry",
        "helpudoc_agent.tools_and_schemas",
    ]
    saved_modules = {name: sys.modules.pop(name, None) for name in module_names}
    client = None
    try:
        _install_dependency_stubs()
        runtime_pkg = ModuleType("helpudoc_agent.runtime")
        runtime_pkg.__path__ = []
        sys.modules["helpudoc_agent.runtime"] = runtime_pkg

        agent_registry_stub = ModuleType("helpudoc_agent.runtime.agent_registry")
        agent_registry_stub.AgentRegistry = RegistryStub
        agent_registry_stub.ZENOVA_IMAGE_MODE = "qwen-image-2.1"
        sys.modules["helpudoc_agent.runtime.agent_registry"] = agent_registry_stub

        tools_stub = ModuleType("helpudoc_agent.tools_and_schemas")
        tools_stub.ToolFactory = ToolFactoryStub
        tools_stub.GeminiClientManager = GeminiClientManagerStub
        sys.modules["helpudoc_agent.tools_and_schemas"] = tools_stub

        import helpudoc_agent.api.app as api_app_module

        repo_scoped_workspace = (
            CURRENT_DIR / "backend" / "workspaces" / ".pytest-skill-contract" / tmp_path.name
        )
        repo_scoped_workspace.mkdir(parents=True, exist_ok=True)

        class CustomSettings(SettingsStub):
            backend = SimpleNamespace(
                workspace_root=repo_scoped_workspace,
                skills_root=CURRENT_DIR / "skills",
            )

        monkeypatch.setattr(api_app_module, "load_settings", lambda *_args, **_kwargs: CustomSettings())
        monkeypatch.setattr(api_app_module, "SourceTracker", SourceTrackerStub)
        monkeypatch.setattr(api_app_module, "GeminiClientManager", GeminiClientManagerStub)
        monkeypatch.setattr(api_app_module, "ToolFactory", ToolFactoryStub)
        monkeypatch.setattr(api_app_module, "AgentRegistry", RegistryStub)
        monkeypatch.setattr(
            api_app_module,
            "build_dependency_diagnostic",
            lambda: {
                "document_inspection": True,
                "knowledge_navigation": True,
                "officecli": {
                    "ready": True,
                    "version": "1.0.143",
                    "binary_sha256": "test",
                },
            },
        )

        import helpudoc_agent.app as _app_shim  # noqa: F401

        import agent.main as agent_main

        client = TestClient(agent_main.app)
        response = client.get("/skills/data/dashboard/contract")
        assert response.status_code == 200
        payload = response.json()
        assert payload["skillId"] == "data/dashboard"
        assert payload["requiresHitlPlan"] is True
        assert "request_plan_approval" in payload["tools"]
    finally:
        if client is not None:
            client.close()
        sys.modules.pop("helpudoc_agent.runtime.agent_registry", None)
        sys.modules.pop("helpudoc_agent.runtime", None)
        sys.modules.pop("helpudoc_agent.tools_and_schemas", None)
        sys.modules.pop("helpudoc_agent.api.app", None)
        sys.modules.pop("helpudoc_agent.api", None)
        sys.modules.pop("helpudoc_agent.app", None)
        for name, module in saved_modules.items():
            if module is not None:
                sys.modules[name] = module
            elif name not in (
                "helpudoc_agent.runtime",
                "helpudoc_agent.runtime.agent_registry",
                "helpudoc_agent.tools_and_schemas",
                "helpudoc_agent.api",
                "helpudoc_agent.api.app",
                "helpudoc_agent.app",
            ):
                sys.modules.pop(name, None)

# --- SummarizationMiddleware output must never reach the chat stream ----------------
#
# The summary call runs inside the agent graph, so under streaming its tokens arrive as
# ordinary model events. Relaying them showed the internal "SESSION INTENT / SUMMARY /
# ARTIFACTS / NEXT STEPS" summary to the user as the answer (#121).

SUMMARY_TEXT = "SESSION INTENT None. SUMMARY None. ARTIFACTS None. NEXT STEPS None."
ANSWER_TEXT = "Here is the reply in template 2a."


@pytest.fixture(scope="module")
def real_summarization_events():
    """Stream a real LangChain agent whose summarization middleware (Lumo's) fires.

    Module scope makes this run before client_with_stubs installs its stand-ins, so the
    events have the shapes the installed LangChain and LangGraph actually produce.
    The modules it imports are removed again afterwards, so client_with_stubs starts
    from the same state as in every other test.
    """
    import asyncio
    import inspect

    modules_before = set(sys.modules)

    from langchain.agents import create_agent
    from helpudoc_agent.runtime.summarization import LumoSummarizationMiddleware
    from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
    from langchain_core.messages import AIMessage, HumanMessage

    # One model serves both calls, as in AgentRegistry: the summary first, then the answer.
    model = GenericFakeChatModel(messages=iter([AIMessage(SUMMARY_TEXT), AIMessage(ANSWER_TEXT)]))
    agent = create_agent(
        model=model,
        tools=[],
        middleware=[LumoSummarizationMiddleware(model=model, trigger=("tokens", 50), keep=("messages", 2))],
    )
    history = []
    for turn in range(6):
        history += [HumanMessage(f"question {turn} " + "w " * 40), AIMessage(f"answer {turn} " + "v " * 40)]
    history.append(HumanMessage("Show templates 2a and 2b"))

    async def record():
        stream = agent.astream_events({"messages": history}, version="v3")
        if inspect.isawaitable(stream):
            stream = await stream
        return [event async for event in stream]

    try:
        return asyncio.run(record())
    finally:
        for name in set(sys.modules) - modules_before:
            sys.modules.pop(name, None)


class ReplayStreamingAgent:
    def __init__(self, events):
        self._events = events

    async def astream_events(self, *_args, **_kwargs):
        for event in self._events:
            yield event


def _stream_tokens(client, registry, workspace_id, agent):
    registry.set_runtime("research", workspace_id, DummyRuntime(workspace_id, agent))
    with client.stream(
        "POST",
        f"/agents/research/workspace/{workspace_id}/chat/stream",
        json={"message": "Show templates 2a and 2b", "history": []},
    ) as response:
        assert response.status_code == 200
        messages = _collect_stream_payloads(response)
    tokens = "".join(item.get("content", "") for item in messages if item.get("type") == "token")
    return tokens, messages


def test_real_summarization_events_carry_the_markers_the_filter_uses(real_summarization_events):
    # Guards a LangChain or LangGraph upgrade: if neither marker is present any more,
    # the filter in chat.py silently stops working.
    summary_deltas = [
        event
        for event in real_summarization_events
        if SUMMARY_TEXT.split()[0] in json.dumps(event, default=str)
        and isinstance(event, dict)
        and event.get("method") == "messages"
    ]
    assert summary_deltas, "the fake summary never streamed; the middleware did not fire"
    for event in summary_deltas:
        metadata = event["params"]["data"][1]
        assert metadata.get("lc_source") == "summarization" or str(
            metadata.get("langgraph_node", "")
        ).startswith("SummarizationMiddleware")


def test_chat_stream_hides_real_summarization_middleware_output(real_summarization_events, client_with_stubs):
    client, registry, _ = client_with_stubs

    tokens, messages = _stream_tokens(
        client, registry, "workspace-real-summary", ReplayStreamingAgent(real_summarization_events)
    )

    assert tokens == ANSWER_TEXT
    assert "SESSION INTENT" not in json.dumps(messages)
    assert messages[-1]["type"] == "done"


class V3SummarizationContentBlockAgent:
    """Hand-built v3 events: a summary block, then the real answer block."""

    def __init__(self, summary_metadata):
        self._summary_metadata = summary_metadata

    async def astream_events(self, *_args, **_kwargs):
        answer_metadata = {"langgraph_node": "model", "run_id": "answer-run"}
        blocks = [
            (SUMMARY_TEXT, self._summary_metadata),
            (ANSWER_TEXT, answer_metadata),
        ]
        seq = 0
        for text, metadata in blocks:
            for payload in (
                {"event": "message-start", "role": "ai"},
                {"event": "content-block-start", "index": 0, "content": {"type": "text", "text": ""}},
                {"event": "content-block-delta", "index": 0, "delta": {"type": "text-delta", "text": text[:10]}},
                {"event": "content-block-delta", "index": 0, "delta": {"type": "text-delta", "text": text[10:]}},
                {"event": "content-block-finish", "index": 0, "content": {"type": "text", "text": text}},
                {"event": "message-finish"},
            ):
                seq += 1
                yield {
                    "type": "event",
                    "seq": seq,
                    "method": "messages",
                    "params": {"namespace": [], "timestamp": seq, "data": (payload, metadata)},
                }


@pytest.mark.parametrize(
    "summary_metadata",
    [
        {"lc_source": "summarization", "langgraph_node": "SummarizationMiddleware.before_model"},
        {"lc_source": "summarization"},
        {"langgraph_node": "SummarizationMiddleware.before_model"},
    ],
    ids=["both-markers", "lc-source-only", "node-only"],
)
def test_chat_stream_hides_v3_summary_blocks_including_finish(summary_metadata, client_with_stubs):
    client, registry, _ = client_with_stubs

    tokens, _ = _stream_tokens(
        client, registry, "workspace-v3-summary", V3SummarizationContentBlockAgent(summary_metadata)
    )

    # The finish event matters: with no deltas recorded for the summary block, the
    # finish branch would otherwise emit the whole summary as a "missing suffix".
    assert tokens == ANSWER_TEXT


class V1SummarizationStreamingAgent:
    async def astream_events(self, *_args, **_kwargs):
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "summary-run",
            "metadata": {"lc_source": "summarization"},
            "data": {"chunk": {"role": "assistant", "content": SUMMARY_TEXT}},
        }
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "model-run",
            "metadata": {"langgraph_node": "model"},
            "data": {"chunk": {"role": "assistant", "content": ANSWER_TEXT}},
        }


def test_chat_stream_hides_v1_summarization_tokens(client_with_stubs):
    client, registry, _ = client_with_stubs

    tokens, _ = _stream_tokens(client, registry, "workspace-v1-summary", V1SummarizationStreamingAgent())

    assert tokens == ANSWER_TEXT


def test_tool_start_carries_full_input_only_for_code_running_tools(client_with_stubs):
    from helpudoc_agent.api.routes.chat import _tool_start_event

    code = '{"inline_code": "import openpyxl\\n' + "x = 1\\n" * 400 + '"}'
    event = _tool_start_event("run_skill_python_script", code)
    assert event["content"] == code[:200]
    assert event["auditInput"] == code  # the whole code, for the audit bucket

    assert "auditInput" not in _tool_start_event("read_file", code)
    assert _tool_start_event("eval", "1 + 1")["auditInput"] == "1 + 1"
    assert "auditInput" not in _tool_start_event("run_skill_python_script", "")


class OneTokenAgent:
    async def astream_events(self, *_args, **_kwargs):
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "model-run",
            "data": {"chunk": {"role": "assistant", "content": "ok"}},
        }


def test_stream_settles_the_thread_of_a_run_only(client_with_stubs, monkeypatch):
    import helpudoc_agent.api.routes.chat as chat_routes

    client, registry, _ = client_with_stubs
    registry.set_runtime("research", "workspace-settle", DummyRuntime("workspace-settle", OneTokenAgent()))
    settled = []

    async def record(agent, saver, config, *, saw_interrupt):
        settled.append((config, saw_interrupt))

    monkeypatch.setattr(chat_routes, "settle_run_thread", record)
    for body in (
        {"message": "a", "history": [], "langfuseTraceContext": {"runId": "run-1", "threadId": "run-1"}},
        {"message": "b", "history": []},
    ):
        with client.stream("POST", "/agents/research/workspace/workspace-settle/chat/stream", json=body) as response:
            assert response.status_code == 200
            payloads = _collect_stream_payloads(response)
        assert payloads[-1]["status"] == "completed"
    assert settled[0][0]["configurable"]["thread_id"] == "run-1" and settled[0][1] is False
    assert settled[1][0] is None  # no run id: a stable thread, left alone


# --- Conversation archive is bound to one run (governance) -----------------------------------

class ArchiveRecordingAgent:
    """Records which conversation archive is visible inside the run's task."""

    def __init__(self):
        self.seen = []

    async def astream_events(self, *_args, **_kwargs):
        from helpudoc_agent.tools.workspace.builtins.conversation_archive import current_conversation_archive

        archive = current_conversation_archive()
        self.seen.append(archive.conversation_id if archive else None)
        yield {
            "event": "on_chat_model_stream",
            "name": "test-model",
            "run_id": "model-run",
            "data": {"chunk": {"role": "assistant", "content": "ok"}},
        }


def test_conversation_archive_is_visible_only_in_the_run_it_was_sent_with(client_with_stubs):
    client, registry, _ = client_with_stubs
    agent = ArchiveRecordingAgent()
    registry.set_runtime("research", "workspace-archive", DummyRuntime("workspace-archive", agent))
    archive = {
        "conversationId": "conv-alice",
        "truncated": False,
        "messages": [{"id": "1", "role": "user", "createdAt": "2026-11-16T05:04:00Z", "content": "case details"}],
    }

    for body in (
        {"message": "first", "history": [], "conversationArchive": archive},
        {"message": "second", "history": []},  # same cached runtime, no archive sent
    ):
        with client.stream("POST", "/agents/research/workspace/workspace-archive/chat/stream", json=body) as response:
            assert response.status_code == 200
            _collect_stream_payloads(response)

    assert agent.seen == ["conv-alice", None]
    runtime_context = registry._runtimes[("research", "workspace-archive")].workspace_state.context if hasattr(registry, "_runtimes") else {}
    assert "conversationArchive" not in json.dumps(runtime_context, default=str)


def test_a_run_stopped_at_its_limit_says_so_and_the_next_one_does_not(client_with_stubs):
    from helpudoc_agent.run_work import mark_stopped

    class LimitedAgent:
        def __init__(self, stop):
            self.stop = stop

        async def astream_events(self, *_args, **_kwargs):
            if self.stop:
                mark_stopped()
            yield {"event": "on_chat_model_stream", "name": "test-model", "run_id": "r",
                   "data": {"chunk": {"role": "assistant", "content": "Part one."}}}

    client, registry, _ = client_with_stubs
    for stop in (True, False):
        registry.set_runtime("research", f"workspace-limit-{stop}", DummyRuntime(f"workspace-limit-{stop}", LimitedAgent(stop)))
        with client.stream("POST", f"/agents/research/workspace/workspace-limit-{stop}/chat/stream", json={"message": "a", "history": []}) as response:
            payloads = _collect_stream_payloads(response)
        text = "".join(p.get("content", "") for p in payloads if p.get("type") == "token")
        assert text.startswith("Part one.") and ("work limit" in text) is stop
        assert payloads[-1]["status"] == "completed"


class V3TextBlocksAgent:
    """Each text is one model message, streamed in pieces of `size` characters."""

    def __init__(self, *texts, size=3, finish=True):
        self._texts, self._size, self._finish = texts, size, finish

    async def astream_events(self, *_args, **_kwargs):
        seq = 0
        for number, text in enumerate(self._texts):
            pieces = [text[i : i + self._size] for i in range(0, len(text), self._size)]
            payloads = [
                {"event": "message-start", "role": "ai"},
                {"event": "content-block-start", "index": 0, "content": {"type": "text", "text": ""}},
                *(
                    {"event": "content-block-delta", "index": 0, "delta": {"type": "text-delta", "text": piece}}
                    for piece in pieces
                ),
            ]
            if self._finish:
                payloads.append(
                    {"event": "content-block-finish", "index": 0, "content": {"type": "text", "text": text}}
                )
            payloads.append({"event": "message-finish"})
            for payload in payloads:
                seq += 1
                data = (payload, {"langgraph_node": "model", "run_id": f"run-{number}"})
                yield {
                    "type": "event",
                    "seq": seq,
                    "method": "messages",
                    "params": {"namespace": [], "timestamp": seq, "data": data},
                }


WRITTEN_CALL = "call:default_api:write_todos{todos:[{content:Read the rules,status:completed}]}"


@pytest.mark.parametrize("finish", [True, False], ids=["finish", "no-finish"])
@pytest.mark.parametrize("size", [1, 4, 17, 500])
@pytest.mark.parametrize(
    "texts, shown",
    [
        ((WRITTEN_CALL, "The answer."), "The answer."),
        (("First I read it. ", WRITTEN_CALL, "The answer."), "First I read it. The answer."),
        (("```tool_code\nprint(default_api.read(a=1))\n```", "Done."), "Done."),
        ((f"{WRITTEN_CALL} is not a real call.",), f"{WRITTEN_CALL} is not a real call."),
        ((f"Gemini wrote {WRITTEN_CALL}",), f"Gemini wrote {WRITTEN_CALL}"),
        (("print it, then call me",), "print it, then call me"),
        (("call",), "call"),
        (("```python\nprint(1)\n```",), "```python\nprint(1)\n```"),
        (("\n\n  | A |\n|---|\n",), "\n\n  | A |\n|---|\n"),
    ],
    ids=["leak", "after-text", "tool-code", "explains", "mentions", "words", "one-word", "code", "table"],
)
def test_chat_stream_never_shows_a_written_tool_call(texts, shown, size, finish, client_with_stubs):
    client, registry, _ = client_with_stubs

    tokens, messages = _stream_tokens(
        client, registry, "workspace-written-call", V3TextBlocksAgent(*texts, size=size, finish=finish)
    )

    assert tokens == shown
    assert messages[-1]["type"] == "done"


def test_chat_stream_releases_ordinary_text_with_its_first_piece(client_with_stubs):
    client, registry, _ = client_with_stubs

    _, messages = _stream_tokens(
        client, registry, "workspace-first-piece", V3TextBlocksAgent("The answer is 4.", size=4)
    )

    assert [m["content"] for m in messages if m["type"] == "token"] == ["The ", "answ", "er i", "s 4."]


class WrittenCallModel(BaseChatModel):
    """Streams the next reply of a list, and the last one for ever after."""

    replies: list
    seen: list = []

    @property
    def _llm_type(self):
        return "written-call"

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        raise NotImplementedError

    async def _astream(self, messages, stop=None, run_manager=None, **kwargs):
        text = self.replies[min(len(self.seen), len(self.replies) - 1)]
        self.seen.append(messages)
        for start in range(0, len(text), 5):
            piece = text[start : start + 5]
            yield ChatGenerationChunk(message=AIMessageChunk(content=[{"type": "text", "text": piece, "index": 0}]))
        yield ChatGenerationChunk(message=AIMessageChunk(content="", response_metadata={"finish_reason": "STOP"}))


def _written_call_agent(*replies):
    from langchain.agents import create_agent
    from helpudoc_agent.middleware.empty_reply import EmptyReplyMiddleware

    return create_agent(
        model=WrittenCallModel(replies=list(replies), seen=[]), tools=[], middleware=[EmptyReplyMiddleware()]
    )


def test_a_real_agent_recovers_and_the_user_sees_only_the_answer(client_with_stubs):
    client, registry, _ = client_with_stubs

    tokens, messages = _stream_tokens(
        client, registry, "workspace-recovers", _written_call_agent(WRITTEN_CALL, WRITTEN_CALL, "The answer.")
    )

    assert tokens == "The answer."
    assert not any(m["type"] == "error" for m in messages)


def test_a_real_agent_that_cannot_recover_fails_in_plain_words(client_with_stubs):
    client, registry, _ = client_with_stubs

    tokens, messages = _stream_tokens(client, registry, "workspace-no-recovery", _written_call_agent(WRITTEN_CALL))

    errors = [m["message"] for m in messages if m["type"] == "error"]
    assert tokens == "" and len(errors) == 1 and errors[0].startswith("Lumo could not finish this request")
    assert "default_api" not in json.dumps(messages)


def test_summary_state_messages_do_not_enter_interrupt_text_fallback(client_with_stubs, monkeypatch):
    from helpudoc_agent.api.routes import chat as chat_route
    from langchain_core.messages import HumanMessage

    client, registry, _ = client_with_stubs
    scanned = []
    original = chat_route.extract_interrupt_payload_from_tool_text

    def record_scanned_text(text):
        scanned.append(text)
        return original(text)

    monkeypatch.setattr(chat_route, "extract_interrupt_payload_from_tool_text", record_scanned_text)
    summary = HumanMessage("Archived context marker", additional_kwargs={"lc_source": "summarization"})
    state = {"messages": [summary]}
    event = {"method": "values", "params": {"data": state}}
    _, messages = _stream_tokens(client, registry, "workspace-summary-state", ReplayStreamingAgent([event]))

    assert messages[-1]["type"] == "done"
    assert not any("Archived context marker" in text for text in scanned)
