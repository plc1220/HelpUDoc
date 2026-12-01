"""Reasoning text in LangGraph v3 content-block events."""
from __future__ import annotations

from typing import Any


def reasoning_delta_text(block: Any) -> str:
    """Return the reasoning text of a v3 `reasoning-delta` block, else ''."""
    if not isinstance(block, dict) or block.get("type") != "reasoning-delta":
        return ""
    reasoning = block.get("reasoning")
    return reasoning if isinstance(reasoning, str) else ""
