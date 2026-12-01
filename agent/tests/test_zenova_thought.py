from helpudoc_agent.api.stream_reasoning import reasoning_delta_text


def test_reasoning_delta_becomes_thought_text_and_text_delta_does_not() -> None:
    # Delta shapes taken from astream_events(version="v3") on a ChatZenova stream.
    assert reasoning_delta_text({"type": "reasoning-delta", "reasoning": "User wants"}) == "User wants"
    assert reasoning_delta_text({"type": "text-delta", "text": "Hello"}) == ""
