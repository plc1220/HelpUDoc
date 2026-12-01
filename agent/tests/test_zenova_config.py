from helpudoc_agent.configuration import load_settings


def test_zenova_block_loads_with_api_key_from_env(monkeypatch) -> None:
    monkeypatch.setenv("ZENOVA_API_KEY", "test-key")
    monkeypatch.setenv("ZENOVA_BASE_URL", "http://gateway.test/v1")

    settings = load_settings()

    assert settings.zenova is not None
    assert settings.zenova.chat_model == "Inferact/Qwen3.8-27B-NVFP4-rqiz"
    assert settings.zenova.base_url == "http://gateway.test/v1"
    assert settings.zenova.api_key == "test-key"
