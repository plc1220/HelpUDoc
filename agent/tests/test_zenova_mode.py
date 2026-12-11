from helpudoc_agent.configuration import load_settings
from helpudoc_agent.runtime.agent_registry import AgentRegistry


def test_zenova_personas_resolve_to_their_own_modes() -> None:
    registry = AgentRegistry(load_settings(), tool_factory=None)

    assert registry._resolve_mode("qwen-4") == "qwen-4"
    assert registry._resolve_mode("qwen-image-2.1") == "qwen-image-2.1"
    assert registry._resolve_mode("fast") == "fast"
