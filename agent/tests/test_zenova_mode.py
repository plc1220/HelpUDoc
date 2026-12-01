from helpudoc_agent.configuration import load_settings
from helpudoc_agent.runtime.agent_registry import AgentRegistry


def test_zenova_personas_resolve_to_their_own_modes() -> None:
    registry = AgentRegistry(load_settings(), tool_factory=None)

    assert registry._resolve_mode("qwen-3.8") == "qwen-3.8"
    assert registry._resolve_mode("qwen-image") == "qwen-image"
    assert registry._resolve_mode("fast") == "fast"
