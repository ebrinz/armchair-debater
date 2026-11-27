import pytest

import providers

PROVIDER_VARS = [
    "LLM_PROVIDER",
    "SPEECH_PROVIDER",
    "GENERAL_COMPUTE_API_KEY",
    "GENERAL_COMPUTE_MODEL",
    "OPENAI_API_KEY",
    "OPENAI_MODEL",
    "OPENAI_STT_MODEL",
    "OPENAI_TTS_MODEL",
    "OPENAI_TTS_VOICE",
    "GRADIUM_API_KEY",
    "GRADIUM_VOICE_ID",
    "GRADIUM_JUDGE_VOICE_ID",
    "OPENAI_JUDGE_VOICE",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_GATEWAY_ID",
    "CLOUDFLARE_LLM_MODEL",
    "CLOUDFLARE_STT_MODEL",
    "CLOUDFLARE_TTS_MODEL",
    "CLOUDFLARE_TTS_VOICE",
    "CLOUDFLARE_JUDGE_VOICE",
    "ARMCHAIR_SPEECH_PROVIDER",
]


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    """Start every test from an empty provider environment, whatever the shell exports."""
    for name in PROVIDER_VARS:
        monkeypatch.delenv(name, raising=False)


def test_llm_defaults_to_general_compute(monkeypatch):
    monkeypatch.setenv("GENERAL_COMPUTE_API_KEY", "gc-key")

    config = providers.llm_config()

    assert config.provider == "general_compute"
    assert config.base_url == "https://api.generalcompute.com/v1"
    assert config.model == "deepseek-v3.2"
    assert config.require_key() == "gc-key"


def test_general_compute_model_comes_from_its_env_var(monkeypatch):
    monkeypatch.setenv("GENERAL_COMPUTE_MODEL", "some-model")

    assert providers.llm_config().model == "some-model"


def test_openai_llm_uses_openais_own_endpoint_key_and_model(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "oa-key")

    config = providers.llm_config()

    assert config.provider == "openai"
    assert config.base_url is None  # the client's default: api.openai.com
    assert config.model == "gpt-4.1"
    assert config.require_key() == "oa-key"


def test_openai_model_comes_from_its_env_var(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_MODEL", "another-model")
    monkeypatch.setenv("GENERAL_COMPUTE_MODEL", "not-this-one")

    assert providers.llm_config().model == "another-model"


def test_provider_name_is_forgiving_about_case_and_spaces(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", " OpenAI ")

    assert providers.llm_config().provider == "openai"


def test_unknown_llm_provider_names_the_valid_ones(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "clippy")

    with pytest.raises(ValueError, match="general_compute.*openai"):
        providers.llm_config()


def test_a_missing_key_is_an_error_not_a_fallback_to_another_providers_key(monkeypatch):
    # The OpenAI client falls back to OPENAI_API_KEY when handed no key, which
    # would send that key to General Compute's endpoint.
    monkeypatch.setenv("OPENAI_API_KEY", "oa-key")

    with pytest.raises(RuntimeError, match="GENERAL_COMPUTE_API_KEY"):
        providers.llm_config().require_key()


def test_general_compute_chat_limits_keep_todays_parameters():
    assert providers.llm_config().limits(400, temperature=0.1) == {
        "max_tokens": 400,
        "temperature": 0.1,
    }
    assert providers.llm_config().limits(1) == {"max_tokens": 1}


def test_openai_chat_limits_use_the_current_parameter_and_no_temperature(monkeypatch):
    # `max_tokens` is deprecated there and newer models reject it, along with
    # any non-default temperature.
    monkeypatch.setenv("LLM_PROVIDER", "openai")

    assert providers.llm_config().limits(400, temperature=0.1) == {"max_completion_tokens": 400}


def test_speech_defaults_to_gradium(monkeypatch):
    from pipecat.services.gradium.stt import GradiumSTTService
    from pipecat.services.gradium.tts import GradiumTTSService

    monkeypatch.setenv("GRADIUM_API_KEY", "gr-key")

    assert isinstance(providers.make_stt(), GradiumSTTService)
    assert isinstance(providers.make_tts(), GradiumTTSService)


def test_openai_speech(monkeypatch):
    from pipecat.services.openai.stt import OpenAIRealtimeSTTService
    from pipecat.services.openai.tts import OpenAITTSService

    monkeypatch.setenv("SPEECH_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "oa-key")
    monkeypatch.setenv("OPENAI_TTS_VOICE", "some-voice")

    assert isinstance(providers.make_stt(), OpenAIRealtimeSTTService)
    tts = providers.make_tts()
    assert isinstance(tts, OpenAITTSService)
    assert tts._settings.voice == "some-voice"


def test_speech_without_its_key_is_an_error(monkeypatch):
    monkeypatch.setenv("SPEECH_PROVIDER", "openai")

    with pytest.raises(RuntimeError, match="OPENAI_API_KEY"):
        providers.make_stt()
    with pytest.raises(RuntimeError, match="OPENAI_API_KEY"):
        providers.make_tts()


def test_unknown_speech_provider_names_the_valid_ones(monkeypatch):
    monkeypatch.setenv("SPEECH_PROVIDER", "gramophone")

    with pytest.raises(ValueError, match="gradium.*openai"):
        providers.make_stt()


def test_there_is_no_judge_voice_unless_one_is_named(monkeypatch):
    monkeypatch.setenv("GRADIUM_API_KEY", "gr-key")

    assert providers.voices() is None


def test_gradium_voices_for_the_house_and_the_judge(monkeypatch):
    monkeypatch.setenv("GRADIUM_JUDGE_VOICE_ID", "judge-voice")

    assert providers.voices() == {"house": "kKmgHa8qUNt70kTT", "judge": "judge-voice"}

    monkeypatch.setenv("GRADIUM_VOICE_ID", "house-voice")
    assert providers.voices() == {"house": "house-voice", "judge": "judge-voice"}


def test_openai_needs_both_voices_named_to_switch_between_them(monkeypatch):
    # Switching back needs a voice to switch back TO, and the house's OpenAI
    # voice is otherwise the service's own default, which this code cannot name.
    monkeypatch.setenv("SPEECH_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_JUDGE_VOICE", "judge-voice")
    assert providers.voices() is None

    monkeypatch.setenv("OPENAI_TTS_VOICE", "house-voice")
    assert providers.voices() == {"house": "house-voice", "judge": "judge-voice"}


def test_a_judge_voice_the_same_as_the_houses_is_no_judge_voice(monkeypatch):
    monkeypatch.setenv("GRADIUM_VOICE_ID", "same")
    monkeypatch.setenv("GRADIUM_JUDGE_VOICE_ID", "same")

    assert providers.voices() is None


def test_local_speech_runs_on_this_machine(monkeypatch):
    monkeypatch.setenv("SPEECH_PROVIDER", "local")
    monkeypatch.delenv("GRADIUM_API_KEY", raising=False)  # no key needed, so none is spent
    from pipecat.services.kokoro.tts import KokoroTTSService
    from pipecat.services.moonshine.stt import MoonshineSTTService

    assert isinstance(providers.make_stt(), MoonshineSTTService)
    tts = providers.make_tts()
    assert isinstance(tts, KokoroTTSService)
    assert tts._settings.voice == providers.LOCAL_HOUSE_VOICE == "bm_george"
    assert providers.voices() is None


def test_a_playtest_override_wins_over_a_provider_named_in_dotenv(monkeypatch):
    # bot.py loads .env with override=True, which would replace a SPEECH_PROVIDER
    # the playtest driver set; ARMCHAIR_SPEECH_PROVIDER is never written by .env.
    monkeypatch.setenv("SPEECH_PROVIDER", "gradium")
    monkeypatch.setenv("ARMCHAIR_SPEECH_PROVIDER", "local")
    assert providers.speech_provider() == "local"
    monkeypatch.delenv("ARMCHAIR_SPEECH_PROVIDER")
    assert providers.speech_provider() == "gradium"


def test_the_developer_role_is_kept_unless_the_model_needs_it_converted(monkeypatch):
    # Benchmark, 2026-10-14: minimax-m2.7 and gpt-oss-120b on General Compute ignore
    # "developer" messages and never call the flow's tools, but follow the same
    # instructions sent as "user", about five times faster than deepseek-v3.2.
    monkeypatch.delenv("LLM_DEVELOPER_ROLE", raising=False)
    assert providers.llm_config().developer_role is True
    monkeypatch.setenv("LLM_DEVELOPER_ROLE", "false")
    assert providers.llm_config().developer_role is False
    monkeypatch.setenv("LLM_DEVELOPER_ROLE", "0")
    assert providers.llm_config().developer_role is False


def test_the_bot_tells_the_llm_service_whether_to_convert_developer_messages(monkeypatch):
    import bot

    monkeypatch.setenv("GENERAL_COMPUTE_API_KEY", "test-key")  # constructing the service calls nothing
    monkeypatch.setenv("LLM_DEVELOPER_ROLE", "false")
    assert bot.make_llm(providers.llm_config()).supports_developer_role is False
    monkeypatch.delenv("LLM_DEVELOPER_ROLE")
    assert bot.make_llm(providers.llm_config()).supports_developer_role is True


def _cloudflare(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "cloudflare")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "cf-token")
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acct123")


def test_cloudflare_llm_points_at_the_account_endpoint(monkeypatch):
    _cloudflare(monkeypatch)

    config = providers.llm_config()

    assert config.provider == "cloudflare"
    assert config.base_url == "https://api.cloudflare.com/client/v4/accounts/acct123/ai/v1"
    assert config.model == "openai/gpt-5.4-mini"
    assert config.require_key() == "cf-token"
    assert config.headers == {"cf-aig-gateway-id": "default"}


def test_cloudflare_llm_model_and_gateway_come_from_env(monkeypatch):
    _cloudflare(monkeypatch)
    monkeypatch.setenv("CLOUDFLARE_LLM_MODEL", "openai/gpt-4.1")
    monkeypatch.setenv("CLOUDFLARE_GATEWAY_ID", "armchair")

    config = providers.llm_config()

    assert config.model == "openai/gpt-4.1"
    assert config.headers == {"cf-aig-gateway-id": "armchair"}


def test_cloudflare_without_an_account_id_is_an_error(monkeypatch):
    _cloudflare(monkeypatch)
    monkeypatch.delenv("CLOUDFLARE_ACCOUNT_ID")

    with pytest.raises(RuntimeError, match="CLOUDFLARE_ACCOUNT_ID"):
        providers.llm_config()


def test_cloudflare_without_a_token_is_an_error_naming_it(monkeypatch):
    _cloudflare(monkeypatch)
    monkeypatch.delenv("CLOUDFLARE_API_TOKEN")

    with pytest.raises(RuntimeError, match="CLOUDFLARE_API_TOKEN"):
        providers.llm_config().require_key()


def test_cloudflare_limits_use_max_completion_tokens(monkeypatch):
    _cloudflare(monkeypatch)

    assert providers.llm_config().limits(400, temperature=0.1) == {"max_completion_tokens": 400}


def test_other_providers_send_no_extra_headers(monkeypatch):
    assert providers.llm_config().headers == {}
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    assert providers.llm_config().headers == {}


def test_the_bot_gives_the_llm_service_the_gateway_header(monkeypatch):
    import bot

    _cloudflare(monkeypatch)

    llm = bot.make_llm(providers.llm_config())

    assert llm._client.default_headers["cf-aig-gateway-id"] == "default"


def _cloudflare_speech(monkeypatch):
    monkeypatch.setenv("SPEECH_PROVIDER", "cloudflare")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "cf-token")
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acct123")


def test_cloudflare_speech_is_nova_in_and_aura_out(monkeypatch):
    from cloudflare_speech import CloudflareSTTService, CloudflareTTSService

    _cloudflare_speech(monkeypatch)

    stt, tts = providers.make_stt(), providers.make_tts()

    assert isinstance(stt, CloudflareSTTService)
    assert stt._settings.model == "@cf/deepgram/nova-3"
    assert (stt._token, stt._account, stt._gateway) == ("cf-token", "acct123", "default")
    assert isinstance(tts, CloudflareTTSService)
    assert tts._cloudflare_model == "@cf/deepgram/aura-1"
    assert tts._settings.voice == "zeus"


def test_cloudflare_speech_models_and_voice_come_from_env(monkeypatch):
    _cloudflare_speech(monkeypatch)
    monkeypatch.setenv("CLOUDFLARE_STT_MODEL", "@cf/deepgram/nova-9")
    monkeypatch.setenv("CLOUDFLARE_TTS_MODEL", "@cf/deepgram/aura-9")
    monkeypatch.setenv("CLOUDFLARE_TTS_VOICE", "orion")
    monkeypatch.setenv("CLOUDFLARE_GATEWAY_ID", "armchair")

    stt, tts = providers.make_stt(), providers.make_tts()

    assert stt._settings.model == "@cf/deepgram/nova-9"
    assert stt._gateway == "armchair"
    assert tts._cloudflare_model == "@cf/deepgram/aura-9"
    assert tts._settings.voice == "orion"


def test_cloudflare_speech_without_its_token_is_an_error(monkeypatch):
    _cloudflare_speech(monkeypatch)
    monkeypatch.delenv("CLOUDFLARE_API_TOKEN")

    with pytest.raises(RuntimeError, match="CLOUDFLARE_API_TOKEN"):
        providers.make_stt()
    with pytest.raises(RuntimeError, match="CLOUDFLARE_API_TOKEN"):
        providers.make_tts()


def test_cloudflare_has_a_judge_voice_only_when_one_is_named(monkeypatch):
    _cloudflare_speech(monkeypatch)
    assert providers.voices() is None

    monkeypatch.setenv("CLOUDFLARE_JUDGE_VOICE", "zeus")  # the house's own
    assert providers.voices() is None

    monkeypatch.setenv("CLOUDFLARE_JUDGE_VOICE", "orion")
    assert providers.voices() == {"house": "zeus", "judge": "orion"}
