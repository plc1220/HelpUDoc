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
        if generation_chunk is None:
            return None
        choices = chunk.get("choices") or []
        reasoning = choices[0]["delta"].get("reasoning") if choices else None
        if reasoning:
            generation_chunk.message.additional_kwargs["reasoning_content"] = reasoning
        if "model_provider" in generation_chunk.message.response_metadata:
            generation_chunk.message.response_metadata["model_provider"] = "zenova"
        return generation_chunk

    def _get_request_payload(self, input_: Any, *, stop: list[str] | None = None, **kwargs: Any) -> dict:
        """Merge every system message into one first message.

        Qwen's chat template rejects a system message anywhere but first, and the
        agent sends several (its prompt, [Host time], middleware instructions).
        """
        payload = super()._get_request_payload(input_, stop=stop, **kwargs)
        messages = payload.get("messages") or []
        system = [m for m in messages if m.get("role") == "system"]
        if len(system) > 1 or (system and messages[0] is not system[0]):
            text = "\n\n".join(
                m["content"] if isinstance(m["content"], str) else "".join(b.get("text", "") for b in m["content"])
                for m in system
            )
            payload["messages"] = [{"role": "system", "content": text}] + [m for m in messages if m.get("role") != "system"]
        return payload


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
