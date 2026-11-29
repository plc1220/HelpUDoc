"""Optional Langfuse tracing for LangChain / LangGraph runs (self-hosted)."""
from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Sequence

logger = logging.getLogger(__name__)


def _tracing_enabled() -> bool:
    raw = (os.getenv("LANGFUSE_ENABLED") or "").strip().lower()
    if raw in {"1", "true", "yes", "y", "on"}:
        return True
    # Legacy opt-out flag (default off when LANGFUSE_ENABLED unset)
    legacy = (os.getenv("LANGFUSE_TRACING_ENABLED") or "").strip().lower()
    return legacy in {"1", "true", "yes", "y", "on"}


def langfuse_langchain_callbacks() -> List[Any]:
    """Return Langfuse CallbackHandler instances when LANGFUSE_* env is configured."""
    if not _tracing_enabled():
        return []
    public_key = (os.getenv("LANGFUSE_PUBLIC_KEY") or "").strip()
    secret_key = (os.getenv("LANGFUSE_SECRET_KEY") or "").strip()
    base_url = (os.getenv("LANGFUSE_BASE_URL") or os.getenv("LANGFUSE_HOST") or "").strip()
    if not public_key or not secret_key:
        return []
    if not base_url:
        logger.warning(
            "LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are set but LANGFUSE_BASE_URL "
            "(or LANGFUSE_HOST) is missing; Langfuse callbacks disabled."
        )
        return []
    try:
        from helpudoc_agent.langfuse_handler import MetadataLangfuseHandler, metadata_client
    except ModuleNotFoundError as exc:
        logger.warning("Langfuse LangChain integration unavailable: %s", exc)
        return []
    try:
        return [MetadataLangfuseHandler(metadata_client(public_key, secret_key, base_url))]
    except Exception:
        # Tracing must never stop a chat run.
        logger.warning("Langfuse handler could not be created; run continues untraced", exc_info=True)
        return []


def emit_langfuse_trace_payload(handlers: Sequence[Any]) -> Dict[str, str]:
    """Best-effort project-scoped trace link for backend run metadata."""
    for handler in handlers:
        if not handler or not (trace_id := handler.get_trace_id()):
            continue
        out = {"traceId": trace_id}
        try:
            if trace_url := handler.get_trace_url(trace_id):
                out["traceUrl"] = trace_url
        except Exception:
            logger.debug("Langfuse trace URL unavailable", exc_info=True)
        return out
    return {}
