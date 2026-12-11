"""Build and cache DeepAgents / LangChain agents for workspace runs."""
from __future__ import annotations

from copy import deepcopy
import json
import logging
from pathlib import PurePosixPath
from typing import Any, Dict, Tuple

from deepagents.backends import CompositeBackend, FilesystemBackend
from deepagents.backends.protocol import (
    EditResult,
    FileUploadResponse,
    GlobResult,
    GrepResult,
    LsResult,
    ReadResult,
    WriteResult,
)
from deepagents.middleware.filesystem import FilesystemMiddleware
from deepagents.middleware.patch_tool_calls import PatchToolCallsMiddleware
from langchain.agents import create_agent
from langchain.agents.middleware import HumanInTheLoopMiddleware, TodoListMiddleware
from langchain_quickjs.middleware import CodeInterpreterMiddleware

from helpudoc_agent.middleware.empty_reply import EmptyReplyMiddleware
from helpudoc_agent.middleware.tool_failures import ToolFailureMiddleware
from helpudoc_agent.middleware.interaction_contract import InteractionContractMiddleware
from helpudoc_agent.middleware.slide_style_preview import SlideStylePreviewMiddleware
from helpudoc_agent.middleware.implicit_input_guard import ImplicitInputGuardMiddleware
from helpudoc_agent.middleware.mcp_discovery import MCPDiscoveryMiddleware
from ..configuration import Settings
from ..gemini_chat import create_chat_google_generative_ai
from ..zenova_chat import create_zenova_chat_model
from ..state import WorkspaceState, AgentRuntimeState
from ..tools_and_schemas import ToolFactory
from ..tools.workspace.timeouts import env_int
from .summarization import build_summarization_middleware
from ..skills_registry import (
    collect_tool_names,
    get_candidate_mcp_servers,
    load_skills,
    load_context_skills,
    find_skill_for_context,
    is_skill_allowed,
    activate_skill_context,
    sync_skills_to_workspace,
)
from ..mcp_manager import MCPServerManager
from ..tool_guard import GuardedTool
from ..skill_builder import SKILL_BUILDER_SYSTEM_PROMPT, SKILL_BUILDER_TOOL_GROUPS
from ..slide_style_preview import preview_tool_error
from ..memory_store import UserScopedStoreBackend
from ..run_checkpoints import BoundedMemorySaver

logger = logging.getLogger(__name__)
# Persona names the frontend sends (frontend/src/features/workspace/utils/personas.ts).
ZENOVA_CHAT_MODE = "qwen-4"
ZENOVA_IMAGE_MODE = "qwen-image-2.1"
ZENOVA_MODES = frozenset({ZENOVA_CHAT_MODE, ZENOVA_IMAGE_MODE})

# Conversation size (estimated tokens) at which SummarizationMiddleware compresses older
# messages. HELPUDOC_SUMMARY_TRIGGER_TOKENS exists so a test cluster can trigger it in a
# short conversation; production keeps the default.
_DEFAULT_SUMMARY_TRIGGER_TOKENS = 170000


def _summary_trigger_tokens() -> int:
    value = env_int("HELPUDOC_SUMMARY_TRIGGER_TOKENS", _DEFAULT_SUMMARY_TRIGGER_TOKENS)
    return value if value > 0 else _DEFAULT_SUMMARY_TRIGGER_TOKENS

GENERAL_SYSTEM_PROMPT = (
    "You are a general assistant. Use skills for specialized tasks. "
    "Apply progressive disclosure: call list_skills to discover relevant skills, "
    "then load_skill for only the matching SKILL.md and follow its instructions. "
    "If tools are listed in a skill frontmatter, use only those tools while executing that skill; "
    "if no tools are listed, you may use any appropriate tools. "
    "Routing override: for .ppt, .pptx, PowerPoint, Google Slides, native slide decks/templates, or editing an existing native deck, load the pptx skill. "
    "Editing or restyling an existing HTML/web deck stays in frontend-slides Mode C, without restarting creation. "
    "Do not load frontend-slides for PPTX-related work. Use frontend-slides only when the user explicitly asks for a browser-native HTML/web presentation or an animated interactive HTML deck. "
    "For tagged or named PDFs load the pdf skill; for DOCX or Word documents load the docx skill; "
    "for XLSX, XLSM, CSV, or TSV files load the xlsx skill. Search the original document on demand "
    "with search_document and use bounded inspect_document calls; do not require a derived copy or vector index. "
    "For supplied @knowledge context, read the OKF index with knowledge_read and follow only relevant concepts, "
    "Answer the user's latest message. Earlier requests in the conversation that were stopped or left "
    "unanswered are not pending tasks unless the latest message asks for them again. "
    "When the user names a specific record, ID, case or file that is not in your context, call search_workspace "
    "once with that name: it searches file names, document text and earlier messages of this conversation. "
    "If it finds nothing, do not keep searching: ask the user with request_clarification which files or details "
    "to use, and say what was searched and what could not be (for example images). In a scheduled or unattended "
    "run, report that it was not found instead of asking. "
    "using knowledge_search when discovery is needed. "
    "Once a skill is loaded, stay within that skill's workflow until its completion criteria are met "
    "(for example: report requests should end with the report artifact tool, dashboard requests should end with the dashboard tool). "
    "Do not assume skills are copied into the workspace. "
    "For proposal/SOW/RFP requests, always load the proposal-writing skill and write "
    "the proposal to workspace markdown files using write_file (and append_to_report if needed). "
    "Only call request_plan_approval when the loaded skill explicitly requires a plan review checkpoint or the active skill policy says requires_hitl_plan=true. "
    "Use workflow_action to express workflow control as structured data instead of chat prose. "
    "When user input is needed, call workflow_action with action='request_user_interaction' and include gate_id, presentation, props_json, and context_json; "
    "request_interaction and request_clarification are lower-level compatibility tools for the same kind of user-input pause. "
    "If execution is blocked on missing user intent or an unresolved choice, emit a structured user-input action instead of guessing. "
    "When a loaded skill says AskUserQuestion, asks for approval, or asks the human to pick among named options, "
    "you must use workflow_action(action='request_user_interaction'), request_clarification, request_interaction, or request_human_action with structured payloads instead of plain chat prose. "
    "For multi-question forms, populate questions_json. For chooser steps, populate options_json or actions_json with explicit labels, values, and descriptions. "
    "If you need the human to choose from arbitrary next-step actions, call request_human_action. "
    "After calling workflow_action(action='request_user_interaction'), request_interaction, request_clarification, or request_human_action, stop and wait for the resume payload. "
    "Do not continue to later phases, generate previews, or write additional artifacts until the interrupt has been answered. "
    "Only proceed with side-effecting tools after approval (or after applying user edits). "
    "Reply in chat with brief status updates, not full sections. "
    "If no skill applies, proceed with best-effort behavior. "
    "Treat tagged files, published knowledge, and prior workspace documents as grounded project context, "
    "but not as authoritative sources for facts that may have changed recently. "
    "When the user asks for the latest/current model version, pricing, dates, schedules, or other time-sensitive facts, "
    "verify them with allowed fresh sources such as the requested MCP server, official documentation, google_search, "
    "or the url_context tool for explicit user-provided links instead of repeating stale artifact text. "
    "If fresh sources disagree with an attached artifact, say so clearly and prefer the verified fresh source for the answer. "
    "When the user message begins with a [Host time] block, treat those timestamps as authoritative for "
    "\"today\", calendar years, deadlines, and filenames—do not assume an older year from training data."
)

BASE_AGENT_PROMPT = "In order to complete the objective that the user asks of you, you have access to a number of standard tools."
ALWAYS_AVAILABLE_TOOL_GROUPS = (
    "load_skill",
    "list_skills",
    "knowledge_navigation",
    "request_interaction",
    "workflow_action",
)

_STRUCTURED_DATA_SUFFIXES = frozenset({".csv", ".tsv", ".parquet", ".json"})

# read_file returns non-text files whole, as base64. For documents that is useless to the
# model and harmful: a 9 MB PDF arrived as 9.2M characters, which LangChain's token
# estimate counts as ~2.3M tokens, so SummarizationMiddleware fired and the run lost its
# context. Documents go through search_document / inspect_document instead (the pdf and
# sheets skills already forbid read_file on them). Images still use read_file: the
# document tools cannot read them.
_READ_FILE_DOCUMENT_SUFFIXES = frozenset({".pdf", ".docx", ".xlsx", ".xlsm", ".pptx"})
# A scanned PDF has no text for the document tools, so read_file is the only way the
# model sees it. Pass small ones through. 500 KB of PDF is ~680K base64 characters,
# ~170K estimated tokens: the summarization trigger. Stay below it.
_READ_FILE_SCANNED_PDF_MAX_BYTES = 500 * 1024
_SCANNED_PDF_SAMPLE_PAGES = 3
_SCANNED_PDF_MIN_TEXT_CHARS = 40


def _pdf_has_text_layer(path: Path) -> bool:
    """True when the first pages yield text. Unreadable PDFs count as text (route away)."""
    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(str(path))
        text = ""
        for page in reader.pages[:_SCANNED_PDF_SAMPLE_PAGES]:
            text += page.extract_text() or ""
            if len(text.strip()) >= _SCANNED_PDF_MIN_TEXT_CHARS:
                return True
        return len(text.strip()) >= _SCANNED_PDF_MIN_TEXT_CHARS
    except Exception:  # pragma: no cover - a damaged file must not break read_file
        return True


def _document_read_guidance(file_path: str, *, scanned_too_large: bool = False) -> str:
    name = PurePosixPath(str(file_path).replace("\\", "/")).name or str(file_path)
    if scanned_too_large:
        return (
            f"read_file does not return '{name}': it is a scanned PDF without a text layer and "
            "too large to send whole. Use inspect_document on it for page count and metadata, "
            "and ask the user which pages matter or for a smaller excerpt."
        )
    return (
        f"read_file does not return the contents of '{name}'. For PDF, DOCX, XLSX and PPTX files, "
        f"use search_document(file_path=\"{file_path}\", query=...) to find the relevant passages, "
        f"then inspect_document(file_path=\"{file_path}\") to read specific pages, sheets or cells."
    )
_DATA_ARTIFACT_OUTPUT_DIRS = frozenset({"sandbox-runs", "charts", "dashboards", "reports"})


class SkillScopedFilesystemBackend(FilesystemBackend):
    """Keep structured source rows out of a Data Analytics model context."""

    def __init__(self, *, workspace_state: WorkspaceState, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.workspace_state = workspace_state

    def _data_skill_context(self) -> tuple[bool, dict[str, Any]]:
        context = self.workspace_state.context if isinstance(self.workspace_state.context, dict) else {}
        skill_id = str(context.get("active_skill") or "").strip()
        return skill_id == "data" or skill_id.startswith("data/"), context

    def _workspace_write_error(self, operation: str, file_path: str) -> str | None:
        context = self.workspace_state.context if isinstance(self.workspace_state.context, dict) else {}
        preview_error = preview_tool_error(context, "write_file", {"file_path": file_path})
        if preview_error:
            return preview_error
        virtual_path = self._virtual_path(file_path)
        if (
            str(context.get("active_skill") or "").strip() == "research"
            and virtual_path == PurePosixPath("/final-research-report.md")
            and int(context.get("google_search_source_count", 0) or 0) < 1
        ):
            return (
                f"Cannot {operation} '{file_path}' because this research run has no verified Google Search sources. "
                "Stop and report that live web research is unavailable; do not create a sourced report from model memory."
            )
        is_published = context.get("workspace_mode") == "published_read_only"
        write_denied = context.get("can_write_workspace") is False
        if not (is_published or write_denied):
            return None
        if is_published:
            return (
                f"Cannot {operation} '{file_path}' in a published workspace. "
                "Use the published workspace for analysis or edit its Working version."
            )
        return (
            f"Cannot {operation} '{file_path}' with the current workspace access or editing policy. "
            "Ask an owner to grant edit access or review the proposed change."
        )

    def write(self, file_path: str, content: str) -> WriteResult:
        error = self._workspace_write_error("write", file_path)
        if error:
            return WriteResult(error=error)
        return super().write(file_path, content)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        error = self._workspace_write_error("edit", file_path)
        if error:
            return EditResult(error=error)
        return super().edit(file_path, old_string, new_string, replace_all)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        responses: list[FileUploadResponse] = []
        allowed_files: list[tuple[str, bytes]] = []
        for file_path, content in files:
            error = self._workspace_write_error("upload", file_path)
            if error:
                responses.append(FileUploadResponse(path=file_path, error=error))
            else:
                allowed_files.append((file_path, content))
        if allowed_files:
            responses.extend(super().upload_files(allowed_files))
        return responses

    @staticmethod
    def _virtual_path(file_path: str) -> PurePosixPath:
        normalized = str(file_path or "").strip().replace("\\", "/")
        return PurePosixPath("/" + normalized.lstrip("/"))

    def _data_path_is_visible(self, file_path: str, context: dict[str, Any]) -> bool:
        virtual_path = self._virtual_path(file_path)
        top_level = virtual_path.parts[1] if len(virtual_path.parts) > 1 else ""
        if top_level == "sandbox-runs" and len(virtual_path.parts) > 2:
            current_run_ids = {
                str(item).strip()
                for item in context.get("_current_sandbox_run_ids") or []
                if str(item).strip()
            }
            return virtual_path.parts[2] in current_run_ids
        if top_level in {"charts", "dashboards", "reports"} and len(virtual_path.parts) > 2:
            tagged_files = {
                str(item).strip().replace("\\", "/").lstrip("/")
                for item in context.get("tagged_files") or []
                if str(item).strip()
            }
            normalized = str(file_path or "").strip().replace("\\", "/").lstrip("/")
            return normalized in tagged_files
        return True

    def ls(self, path: str) -> LsResult:
        result = super().ls(path)
        is_data_skill, context = self._data_skill_context()
        if not is_data_skill or not result.entries:
            return result
        if not self._data_path_is_visible(path, context):
            return LsResult(entries=[])
        return LsResult(
            error=result.error,
            entries=[
                entry
                for entry in result.entries
                if self._data_path_is_visible(str(entry.get("path") or ""), context)
            ],
        )

    def glob(self, pattern: str, path: str = "/") -> GlobResult:
        result = super().glob(pattern, path=path)
        is_data_skill, context = self._data_skill_context()
        if not is_data_skill or not result.matches:
            return result
        return GlobResult(
            error=result.error,
            matches=[
                match
                for match in result.matches
                if self._data_path_is_visible(str(match.get("path") or ""), context)
            ],
        )

    def grep(
        self,
        pattern: str,
        path: str | None = None,
        glob: str | None = None,
    ) -> GrepResult:
        result = super().grep(pattern, path=path, glob=glob)
        is_data_skill, context = self._data_skill_context()
        if not is_data_skill or not result.matches:
            return result
        visible_matches = []
        for match in result.matches:
            match_path = str(match.get("path") or "")
            virtual_path = self._virtual_path(match_path)
            top_level = virtual_path.parts[1] if len(virtual_path.parts) > 1 else ""
            if (
                virtual_path.suffix.lower() in _STRUCTURED_DATA_SUFFIXES
                and top_level not in _DATA_ARTIFACT_OUTPUT_DIRS
            ):
                continue
            if self._data_path_is_visible(match_path, context):
                visible_matches.append(match)
        return GrepResult(error=result.error, matches=visible_matches)

    def _document_read_guidance(self, file_path: str) -> str | None:
        """Guidance instead of a whole document, or None to read the file normally."""
        suffix = PurePosixPath(str(file_path or "").replace("\\", "/")).suffix.lower()
        if suffix not in _READ_FILE_DOCUMENT_SUFFIXES:
            return None
        if suffix != ".pdf":
            return _document_read_guidance(file_path)
        try:
            resolved = self._resolve_path(file_path)
            if not resolved.is_file():
                return None  # let read() report the missing file as before
            if _pdf_has_text_layer(resolved):
                return _document_read_guidance(file_path)
            if resolved.stat().st_size > _READ_FILE_SCANNED_PDF_MAX_BYTES:
                return _document_read_guidance(file_path, scanned_too_large=True)
        except Exception:  # pragma: no cover - fall back to the normal read path
            return None
        return None

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        is_data_skill, context = self._data_skill_context()
        skill_id = str(context.get("active_skill") or "").strip()
        normalized = str(file_path or "").strip().replace("\\", "/")
        virtual_path = self._virtual_path(file_path)
        top_level = virtual_path.parts[1] if len(virtual_path.parts) > 1 else ""
        if (
            is_data_skill
            and top_level == "sandbox-runs"
            and len(virtual_path.parts) > 2
        ):
            current_run_ids = {
                str(item).strip()
                for item in context.get("_current_sandbox_run_ids") or []
                if str(item).strip()
            }
            sandbox_run_id = virtual_path.parts[2]
            if sandbox_run_id not in current_run_ids:
                return ReadResult(
                    error=(
                        f"Prior sandbox artifact read blocked for '{normalized}'. "
                        "Data Analytics may read only sandbox outputs created during "
                        "the current top-level task."
                    )
                )
        if (
            is_data_skill
            and top_level in {"charts", "dashboards", "reports"}
            and virtual_path.suffix.lower() in _STRUCTURED_DATA_SUFFIXES
        ):
            tagged_files = {
                str(item).strip().replace("\\", "/").lstrip("/")
                for item in context.get("tagged_files") or []
                if str(item).strip()
            }
            relative_path = normalized.lstrip("/")
            if relative_path not in tagged_files:
                return ReadResult(
                    error=(
                        f"Untagged prior artifact read blocked for '{normalized}'. "
                        "Data Analytics may not reuse prior chart, dashboard, or report "
                        "artifacts unless the user explicitly tags that artifact."
                    )
                )
        if (
            is_data_skill
            and virtual_path.suffix.lower() in _STRUCTURED_DATA_SUFFIXES
            and top_level not in _DATA_ARTIFACT_OUTPUT_DIRS
        ):
            return ReadResult(
                error=(
                    f"Structured data read blocked for '{normalized}' while Data Analytics skill "
                    f"'{skill_id}' is active. Use run_skill_python_script with the declared "
                    "'data_workspace' script for schema, profile, and bounded SQL queries instead "
                    "of paging raw rows into model context."
                )
            )
        guidance = self._document_read_guidance(file_path)
        if guidance:
            return ReadResult(error=guidance)
        return super().read(file_path, offset=offset, limit=limit)


def _normalize_mcp_candidate_servers(server_names: Any) -> list[str]:
    normalized: list[str] = []
    seen: set[str] = set()
    for raw_name in server_names or []:
        name = str(raw_name or "").strip()
        if not name or name in seen:
            continue
        seen.add(name)
        normalized.append(name)
    return normalized


def _include_always_available_tool_groups(
    tool_names: list[str],
    configured_tools: Dict[str, Any],
) -> list[str]:
    resolved = list(tool_names)
    for name in ALWAYS_AVAILABLE_TOOL_GROUPS:
        if name in configured_tools and name not in resolved:
            resolved.append(name)
    return resolved


def _clone_preservable_context(context: Dict[str, Any] | None) -> Dict[str, Any]:
    cloned: Dict[str, Any] = {}
    for key, value in (context or {}).items():
        try:
            cloned[key] = deepcopy(value)
        except Exception as exc:  # pragma: no cover - defensive
            logger.info(
                "Skipping non-copyable workspace context key during runtime reuse: %s (%s)",
                key,
                exc,
            )
    return cloned


class AgentRegistry:
    """Caches DeepAgents keyed by (agent_name, workspace_id)."""

    def __init__(self, settings: Settings, tool_factory: ToolFactory, memory_store=None):
        self.settings = settings
        self.tool_factory = tool_factory
        self._memory_store = memory_store
        self._models: Dict[str, object] = {}
        self._checkpointer = BoundedMemorySaver()
        self._cache: Dict[Tuple[str, str, str], AgentRuntimeState] = {}
        self._default_agent_name = "general-assistant"

    def _resolve_mode(self, agent_name: str) -> str:
        name = (agent_name or "").strip().lower()
        if name in ZENOVA_MODES:
            return name
        if name.endswith(":pro") or name.endswith("-pro"):
            return "pro"
        if name.endswith(":lite") or name.endswith("-lite"):
            return "lite"
        if name.endswith(":fast") or name.endswith("-fast"):
            return "fast"
        if name in {"pro", "gemini-pro", "general-assistant-pro"}:
            return "pro"
        if name in {"lite", "gemini-lite", "general-assistant-lite", "flash-lite"}:
            return "lite"
        if name in {"fast", "flash", "general-assistant"}:
            return "fast"
        return "fast"

    def _get_model(
        self,
        model_name: str,
        *,
        thinking_level: str | None = None,
        max_output_tokens: int | None = None,
        provider: str = "gemini",
    ):
        cache_key = json.dumps(
            {
                "provider": provider,
                "model": model_name,
                "thinking_level": thinking_level,
                "max_output_tokens": max_output_tokens,
            },
            sort_keys=True,
        )
        model = self._models.get(cache_key)
        if model is not None:
            return model
        if provider == "zenova":
            model = create_zenova_chat_model(self.settings.zenova)
            self._models[cache_key] = model
            return model
        cfg = self.settings.model
        model = create_chat_google_generative_ai(
            cfg,
            model_name,
            thinking_level=thinking_level or None,
            max_output_tokens=max_output_tokens or None,
        )
        self._models[cache_key] = model
        return model

    async def get_or_create(
        self,
        agent_name: str,
        workspace_id: str,
        initial_context: Dict[str, Any] | None = None,
    ) -> AgentRuntimeState:
        mode = self._resolve_mode(agent_name)
        model_name = self.settings.model.resolve_chat_model_name(mode)
        thinking_level = self.settings.model.resolve_thinking_level(mode)
        max_output_tokens = self.settings.model.resolve_max_output_tokens(mode)
        resolved_name = f"{self._default_agent_name}:{mode}"
        context_payload = initial_context or {}
        calendar_event_refs = context_payload.get("calendar_event_refs") or []
        calendar_source_ids = context_payload.get("calendar_source_ids") or []
        builder_mode = context_payload.get("skill_builder") is True
        policy_key = json.dumps(context_payload.get("mcp_policy", {}) or {}, sort_keys=True, default=str)
        mcp_auth_fingerprint = str(context_payload.get("mcp_auth_fingerprint") or "")
        calendar_scope_key = json.dumps({
            "event": bool(calendar_event_refs),
            "source": bool(calendar_source_ids),
        }, sort_keys=True)
        internet_search_key = "search:on" if context_payload.get("internet_search_enabled") else "search:off"
        skill_sandbox_key = (
            "sandbox:on"
            if (
                context_payload.get("allow_skill_sandbox")
                or context_payload.get("allowSkillSandbox")
                or context_payload.get("allow_script_runner")
                or context_payload.get("allowScriptRunner")
            )
            else "sandbox:off"
        )
        user_key = str(context_payload.get("user_id") or "")
        cache_scope_prefix = f"{user_key}:{policy_key}:"
        skill_versions_key = json.dumps({"allow": context_payload.get("skill_allow_ids", []),
                                         "pins": context_payload.get("skill_version_pins", {}), "builder": builder_mode}, sort_keys=True)
        key = (
            resolved_name,
            workspace_id,
            f"{user_key}:{policy_key}:{mcp_auth_fingerprint}:{internet_search_key}:{skill_sandbox_key}:{skill_versions_key}:{calendar_scope_key}",
        )
        preserved_context: Dict[str, Any] = {}
        if key in self._cache:
            runtime = self._cache[key]
            prospective_context = _clone_preservable_context(runtime.workspace_state.context)
            if context_payload:
                prospective_context.update(context_payload)
            desired_candidates = _normalize_mcp_candidate_servers(
                get_candidate_mcp_servers(
                    prospective_context.get("active_skill_scope"),
                    preferred_server=prospective_context.get("preferred_mcp_server"),
                )
            )
            bound_candidates = _normalize_mcp_candidate_servers(
                runtime.workspace_state.context.get("_bound_mcp_candidates") or []
            )
            if desired_candidates == bound_candidates:
                if context_payload:
                    runtime.workspace_state.context.update(context_payload)
                runtime.workspace_state.context["calendar_event_refs"] = calendar_event_refs
                runtime.workspace_state.context["calendar_source_ids"] = calendar_source_ids
                return runtime
            preserved_context = prospective_context
            self._cache.pop(key, None)

        # Prevent unbounded growth when delegated auth fingerprints rotate over time.
        stale_keys = [
            cache_key
            for cache_key in self._cache.keys()
            if cache_key[0] == resolved_name
            and cache_key[1] == workspace_id
            and str(cache_key[2]).startswith(cache_scope_prefix)
            and cache_key != key
        ]
        for stale_key in stale_keys:
            stale_runtime = self._cache.pop(stale_key, None)
            if stale_runtime is not None and not preserved_context:
                # Preserve in-flight thread/skill state when delegated auth refreshes.
                preserved_context = _clone_preservable_context(stale_runtime.workspace_state.context)

        workspace_base = self.settings.backend.workspace_root
        workspace_base.mkdir(parents=True, exist_ok=True)
        workspace_root = workspace_base / workspace_id
        workspace_root.mkdir(parents=True, exist_ok=True)
        workspace_state = WorkspaceState(workspace_id=workspace_id, root_path=workspace_root)
        if preserved_context:
            workspace_state.context.update(preserved_context)
        if context_payload:
            workspace_state.context.update(context_payload)
        # These capabilities belong to this signed request. Never carry them
        # over as preserved conversational context when the grant is absent.
        workspace_state.context["calendar_event_refs"] = calendar_event_refs
        workspace_state.context["calendar_source_ids"] = calendar_source_ids
        allow_skill_sandbox = bool(
            context_payload.get("allow_skill_sandbox")
            or context_payload.get("allowSkillSandbox")
            or context_payload.get("allow_script_runner")
            or context_payload.get("allowScriptRunner")
        )
        # Without this the model guesses its identity from tool text (e.g. "Gemini's built-in search").
        running_model = self.settings.zenova.chat_model if mode == ZENOVA_CHAT_MODE else model_name
        system_prompt = f"{GENERAL_SYSTEM_PROMPT}\n\nYou are running on the model `{running_model}`."
        if (
            workspace_state.context.get("workspace_mode") == "published_read_only"
            or workspace_state.context.get("can_write_workspace") is False
        ):
            system_prompt += (
                "\n\nThis workspace is read-only for the current role or editing policy. You may inspect and analyze its content, "
                "but you must not create, edit, upload, or generate workspace files. If the user wants "
                "content changes or generated artifacts, explain that an owner must grant edit access "
                "or review the proposed change."
            )
        skills_root = self.settings.backend.skills_root
        active_key = workspace_state.context.get("active_skill")
        if active_key and skills_root is not None:
            active = find_skill_for_context(skills_root, active_key, workspace_state.context)
            if active is not None and is_skill_allowed(active, workspace_state.context):
                activate_skill_context(workspace_state.context, active, plugins_root=self.settings.backend.plugins_root)
            else:
                for field in ("active_skill", "active_skill_scope", "active_skill_version", "active_skill_policy", "active_skill_block_paths"):
                    workspace_state.context.pop(field, None)
        if skills_root is not None:
            skills_root.mkdir(parents=True, exist_ok=True)
            if self.settings.backend.sync_skills_to_workspace and not builder_mode:
                sync_skills_to_workspace(skills_root, workspace_state.root_path)
        skills = load_context_skills(skills_root, workspace_state.context) if skills_root is not None else []
        tool_names = collect_tool_names(skills, plugins_root=self.settings.backend.plugins_root)
        if tool_names:
            tool_names = [name for name in tool_names if name in self.settings.tools]
        if not tool_names:
            tool_names = list(self.settings.tools.keys())
        else:
            tool_names = _include_always_available_tool_groups(tool_names, self.settings.tools)
        # The authenticated Team Chat history reader must be available for any run
        # that carries a signed thread-history scope, even when a selected skill
        # otherwise narrows the tool set (spec F3.4). Its scope is enforced by the
        # signed token, so exposing the tool cannot widen access.
        if (
            isinstance(workspace_state.context, dict)
            and workspace_state.context.get("thread_history_scope")
            and "team_thread_history" in self.settings.tools
            and "team_thread_history" not in tool_names
        ):
            tool_names.append("team_thread_history")
        event_calendar_tools = ('calendar_read', 'calendar_create_event', 'calendar_update_event', 'calendar_delete_event')
        if workspace_state.context.get("calendar_event_refs"):
            for name in event_calendar_tools:
                if name in self.settings.tools and name not in tool_names:
                    tool_names.append(name)
        else:
            tool_names = [name for name in tool_names if name not in event_calendar_tools]
        if workspace_state.context.get("calendar_source_ids"):
            if 'calendar_list_events' in self.settings.tools and 'calendar_list_events' not in tool_names:
                tool_names.append('calendar_list_events')
        else:
            tool_names = [name for name in tool_names if name != 'calendar_list_events']
        if not allow_skill_sandbox:
            tool_names = [name for name in tool_names if name != "run_skill_python_script"]
        if allow_skill_sandbox and "run_skill_python_script" in self.settings.tools and "run_skill_python_script" not in tool_names:
            tool_names.append("run_skill_python_script")
        if workspace_state.context.get("internet_search_enabled"):
            if "google_search" in self.settings.tools and "google_search" not in tool_names:
                tool_names.append("google_search")
            if "url_context" in self.settings.tools and "url_context" not in tool_names:
                tool_names.append("url_context")

        if builder_mode:
            tool_names = [name for name in self.settings.tools if name in SKILL_BUILDER_TOOL_GROUPS]

        builtin_tools = [
            GuardedTool.from_tool(tool, workspace_state=workspace_state)
            for tool in self.tool_factory.build_tools(tool_names, workspace_state)
            if tool is not None
        ]

        active_skill = workspace_state.context.get("active_skill_scope")
        preferred_mcp_server = workspace_state.context.get("preferred_mcp_server")
        candidate_mcp_servers = get_candidate_mcp_servers(
            active_skill,
            preferred_server=str(preferred_mcp_server or "").strip() or None,
        )
        mcp_manager = MCPServerManager(self.settings, workspace_state)
        logger.info(
            "MCP bind candidates resolved (workspace=%s active_skill=%s allowed_by_skill=%s preferred=%s)",
            workspace_id,
            (active_skill or {}).get("skill_id") if isinstance(active_skill, dict) else None,
            candidate_mcp_servers,
            preferred_mcp_server,
        )
        if not builder_mode:
            await mcp_manager.initialize(
                candidate_server_names=candidate_mcp_servers,
                preflight_gemini=self.settings.model.provider == "gemini",
            )
        preferred_server = workspace_state.context.get("preferred_mcp_server")
        normalized_preferred = str(preferred_server).strip() if isinstance(preferred_server, str) else ""
        bound_servers = list(mcp_manager.get_tools_by_server().keys())
        workspace_state.context["preferred_mcp_server_bound"] = bool(
            normalized_preferred and normalized_preferred in bound_servers
        )
        workspace_state.context["_bound_mcp_candidates"] = list(candidate_mcp_servers)

        logger.info(
            "MCP bind results (workspace=%s active_skill=%s allowed_by_rbac=%s accepted=%s rejected=%s)",
            workspace_id,
            (active_skill or {}).get("skill_id") if isinstance(active_skill, dict) else None,
            mcp_manager.get_allowed_server_names(),
            list(mcp_manager.get_tools_by_server().keys()),
            mcp_manager.get_rejected_servers(),
        )
        # MCP schemas/execution are registered by MCPDiscoveryMiddleware. Do not
        # also register raw names here: they can shadow builtins or each other.
        tools = builtin_tools
        def make_backend(runtime) -> CompositeBackend:
            routes = {
                "/memories/": UserScopedStoreBackend(
                    runtime,
                    store=self._memory_store.store if self._memory_store is not None else None,
                ),
            }
            if builder_mode:
                routes = {}
            if skills_root is not None and not builder_mode:
                routes["/skills/"] = FilesystemBackend(
                    root_dir=str(skills_root),
                    virtual_mode=True,
                )
            return CompositeBackend(
                default=SkillScopedFilesystemBackend(
                    workspace_state=workspace_state,
                    root_dir=str(workspace_state.root_path),
                    virtual_mode=self.settings.backend.virtual_mode,
                ),
                routes=routes,
            )

        model = self._get_model(
            model_name,
            thinking_level=thinking_level,
            max_output_tokens=max_output_tokens,
            provider="zenova" if mode == ZENOVA_CHAT_MODE else "gemini",
        )
        interrupt_on = dict(self.settings.backend.interrupt_on or {})
        # request_plan_approval uses HelpUDoc's explicit interrupt tool so it can
        # coexist with clarification/action resume payloads in the same graph.
        interrupt_on.pop("request_plan_approval", None)
        interrupt_on = {name: config for name, config in interrupt_on.items() if config}

        middleware = [
            # First, so its after_model runs last, after the guards have had their say.
            EmptyReplyMiddleware(),
            # Before the other tool wrappers, so it sees what any of them raises.
            ToolFailureMiddleware(),
            TodoListMiddleware(),
            FilesystemMiddleware(backend=make_backend),
            build_summarization_middleware(model, _summary_trigger_tokens()),
            PatchToolCallsMiddleware(),
        ]
        if not builder_mode:
            middleware.append(MCPDiscoveryMiddleware(mcp_manager))
        code_interpreter = self.settings.backend.code_interpreter
        if code_interpreter.enabled and not builder_mode:
            middleware.append(
                CodeInterpreterMiddleware(
                    tool_name=code_interpreter.tool_name,
                    memory_limit=code_interpreter.memory_limit_bytes,
                    timeout=code_interpreter.timeout_seconds,
                    max_ptc_calls=code_interpreter.max_ptc_calls,
                    max_result_chars=code_interpreter.max_result_chars,
                    ptc=code_interpreter.ptc_tools,
                    snapshot_between_turns=code_interpreter.snapshot_between_turns,
                    max_snapshot_bytes=code_interpreter.max_snapshot_bytes,
                )
            )
            logger.info(
                "Code interpreter enabled (workspace=%s ptc_tools=%s)",
                workspace_id,
                code_interpreter.ptc_tools,
            )
        if interrupt_on:
            middleware.append(HumanInTheLoopMiddleware(interrupt_on=interrupt_on))
        middleware.append(InteractionContractMiddleware(enabled=True))
        middleware.append(SlideStylePreviewMiddleware())
        if self.settings.backend.implicit_input_guard:
            middleware.append(ImplicitInputGuardMiddleware(enabled=True))

        full_prompt = SKILL_BUILDER_SYSTEM_PROMPT if builder_mode else (system_prompt + "\n\n" + BASE_AGENT_PROMPT if system_prompt else BASE_AGENT_PROMPT)
        agent = create_agent(
            model=model,
            tools=tools,
            system_prompt=full_prompt,
            middleware=middleware,
            checkpointer=self._checkpointer,
            store=self._memory_store.store if self._memory_store is not None else None,
        ).with_config({"recursion_limit": int(self.settings.backend.recursion_limit)})

        runtime = AgentRuntimeState(agent_name=resolved_name, workspace_state=workspace_state, agent=agent)
        self._cache[key] = runtime
        return runtime
