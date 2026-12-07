"""Classify graph-generated messages separately from a user's current request."""

from collections.abc import Mapping
from typing import Any

from langchain_core.messages import HumanMessage


def is_summary_message(message: Any) -> bool:
    metadata = message.get("additional_kwargs") if isinstance(message, Mapping) else getattr(message, "additional_kwargs", None)
    return isinstance(metadata, Mapping) and metadata.get("lc_source") == "summarization"


def interaction_retry_message(content: str) -> HumanMessage:
    return HumanMessage(content=content, additional_kwargs={"helpudoc_internal_retry": True})
