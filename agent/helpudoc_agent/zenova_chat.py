"""Chat model for the Zenova (Zentrix) OpenAI-compatible gateway."""
from __future__ import annotations

from typing import Any

from langchain_core.outputs import ChatGenerationChunk
from langchain_openai import ChatOpenAI

from .configuration import ZenovaConfig


class ChatZenova(ChatOpenAI):
    """ChatOpenAI that keeps vLLM's streamed `delta.reasoning` text.

    Stock ChatOpenAI drops non-standard delta fields. The reasoning text is
    copied to `additional_kwargs["reasoning_content"]`.

    Chunks are tagged `model_provider="zenova"`. Under the "openai" tag,
    langchain-core's OpenAI block translator ignores `reasoning_content`, so
    the reasoning would never become a v3 `reasoning` content block.
    """

    def _convert_chunk_to_generation_chunk(
        self,
        chunk: dict,
        default_chunk_class: type,
        base_generation_info: dict | None,
    ) -> ChatGenerationChunk | None:
        generation_chunk = super()._convert_chunk_to_generation_chunk(
            chunk, default_chunk_class, base_generation_info
        )
        choices = chunk.get("choices") or []
        delta = (choices[0].get("delta") or {}) if choices else {}
        reasoning = delta.get("reasoning") or delta.get("reasoning_content")
        if generation_chunk is None:
            return None
        if reasoning:
            generation_chunk.message.additional_kwargs["reasoning_content"] = reasoning
        if "model_provider" in generation_chunk.message.response_metadata:
            generation_chunk.message.response_metadata["model_provider"] = "zenova"
        return generation_chunk


def create_zenova_chat_model(config: ZenovaConfig, **kwargs: Any) -> ChatZenova:
    if not config.base_url or not config.chat_model:
        raise ValueError("zenova.base_url and zenova.chat_model are required")
    if not config.api_key:
        raise ValueError("ZENOVA_API_KEY is not set")
    return ChatZenova(
        base_url=config.base_url,
        api_key=config.api_key,
        model=config.chat_model,
        max_tokens=config.chat_max_output_tokens,
        streaming=True,
        stream_usage=True,
        **kwargs,
    )
