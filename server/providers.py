"""Which providers the bot runs on, chosen by two environment variables.

``LLM_PROVIDER``     ``general_compute`` (default), ``openai``, or ``cloudflare``
                     (a model on Cloudflare's bill, through its unified
                     endpoint) — the debater, the judge, and the warm-up all
                     follow it.
``SPEECH_PROVIDER``  ``gradium`` (default), ``openai``, ``cloudflare`` (Deepgram's
                     models on Workers AI, on the same bill), or ``local`` —
                     speech-to-text and text-to-speech.

They are separate so the two can be mixed: OpenAI's LLM with Gradium's speech,
say. No Pipecat imports at module level — ``judge.py`` and ``warmup.py`` read
``llm_config()`` and stay plain Python; the speech services are imported only
when asked for, so the unused provider's extra need not be installed.
"""

import os
from dataclasses import dataclass, field

LLM_PROVIDERS = ("general_compute", "openai", "cloudflare")
SPEECH_PROVIDERS = ("gradium", "openai", "local", "cloudflare")


def _choice(variable: str, valid: tuple[str, ...]) -> str:
    value = os.getenv(variable, valid[0]).strip().lower()
    if value not in valid:
        raise ValueError(f"{variable}={value!r}: expected one of {', '.join(valid)}")
    return value


def _require(variable: str, why: str) -> str:
    """The key, or an error — never ``None``.

    Handed no key, the OpenAI client quietly falls back to ``OPENAI_API_KEY``,
    which would send that key to whichever endpoint it was pointed at.
    """
    value = os.getenv(variable)
    if not value:
        raise RuntimeError(f"{variable} is not set (needed for {why})")
    return value


@dataclass(frozen=True)
class LLMConfig:
    """An OpenAI-compatible chat endpoint: where it is, which model, which key."""

    provider: str
    base_url: str | None  # None is the OpenAI client's own default
    model: str
    key_variable: str
    # Whether to send flow instructions in the "developer" role. Some models on
    # General Compute (minimax-m2.7, gpt-oss-120b) ignore that role and never call
    # the flow's tools; LLM_DEVELOPER_ROLE=false sends them as "user" instead,
    # through Pipecat's own conversion.
    developer_role: bool = True
    # Sent with every request. Cloudflare's endpoint needs the gateway named.
    headers: dict[str, str] = field(default_factory=dict)

    def client_kwargs(self) -> dict:
        """What an OpenAI client is built with: the key, the endpoint, any headers."""
        kwargs: dict = {"api_key": self.require_key(), "base_url": self.base_url}
        if self.headers:
            kwargs["default_headers"] = self.headers
        return kwargs

    def require_key(self) -> str:
        return _require(self.key_variable, f"LLM_PROVIDER={self.provider}")

    def limits(self, max_tokens: int, temperature: float | None = None) -> dict:
        """The chat-completion arguments whose names differ between providers."""
        if self.provider in ("openai", "cloudflare"):
            # `max_tokens` is deprecated there, and newer models reject it along
            # with any temperature but their default.
            return {"max_completion_tokens": max_tokens}
        limits: dict = {"max_tokens": max_tokens}
        if temperature is not None:
            limits["temperature"] = temperature
        return limits


def _developer_role() -> bool:
    return os.getenv("LLM_DEVELOPER_ROLE", "true").strip().lower() not in ("0", "false", "no", "off")


def cloudflare_account() -> str:
    return _require("CLOUDFLARE_ACCOUNT_ID", "the cloudflare provider")


def cloudflare_gateway() -> str:
    return os.getenv("CLOUDFLARE_GATEWAY_ID") or "default"


def llm_config() -> LLMConfig:
    provider = _choice("LLM_PROVIDER", LLM_PROVIDERS)
    if provider == "cloudflare":
        return LLMConfig(
            developer_role=_developer_role(),
            provider=provider,
            base_url=f"https://api.cloudflare.com/client/v4/accounts/{cloudflare_account()}/ai/v1",
            model=os.getenv("CLOUDFLARE_LLM_MODEL", "openai/gpt-5.4-mini"),
            key_variable="CLOUDFLARE_API_TOKEN",
            headers={"cf-aig-gateway-id": cloudflare_gateway()},
        )
    if provider == "openai":
        return LLMConfig(
            developer_role=_developer_role(),
            provider=provider,
            base_url=None,
            # Pipecat's own OpenAILLMService default.
            model=os.getenv("OPENAI_MODEL", "gpt-4.1"),
            key_variable="OPENAI_API_KEY",
        )
    return LLMConfig(
            developer_role=_developer_role(),
        provider=provider,
        base_url="https://api.generalcompute.com/v1",
        model=os.getenv("GENERAL_COMPUTE_MODEL", "deepseek-v3.2"),
        key_variable="GENERAL_COMPUTE_API_KEY",
    )


def speech_provider() -> str:
    # The playtest driver asks for local speech through ARMCHAIR_SPEECH_PROVIDER:
    # bot.py loads .env with override=True, which would replace SPEECH_PROVIDER,
    # but .env never names this one, so the request survives and no credits go.
    if os.getenv("ARMCHAIR_SPEECH_PROVIDER"):
        return _choice("ARMCHAIR_SPEECH_PROVIDER", SPEECH_PROVIDERS)
    return _choice("SPEECH_PROVIDER", SPEECH_PROVIDERS)


# Rupert: low, chest-weighted and resonant, an older British voice (chosen by ear
# from the catalogue on 2026-10-13; the previous default was _6Aslh2DxfmnRLmP).
GRADIUM_HOUSE_VOICE = "kKmgHa8qUNt70kTT"

# SPEECH_PROVIDER=local: Moonshine and Kokoro, on this machine, no key and no
# credits. For playtests, not for people: a stock voice, and Moonshine waits for
# the end of a phrase rather than streaming.
LOCAL_HOUSE_VOICE = "bm_george"


def voices() -> dict[str, str] | None:
    """The house's voice and the judge's, or ``None`` when the verdict is simply
    read in the house's own — which is the default, since a voice ID is the
    user's to choose. Switching needs both named: going back to the house
    afterwards takes a voice to go back TO.
    """
    if speech_provider() == "local":
        return None
    if speech_provider() == "openai":
        house, judge = os.getenv("OPENAI_TTS_VOICE"), os.getenv("OPENAI_JUDGE_VOICE")
    elif speech_provider() == "cloudflare":
        house, judge = _cloudflare_voice(), os.getenv("CLOUDFLARE_JUDGE_VOICE")
    else:
        house = os.getenv("GRADIUM_VOICE_ID", GRADIUM_HOUSE_VOICE)
        judge = os.getenv("GRADIUM_JUDGE_VOICE_ID")
    if not house or not judge or house == judge:
        return None
    return {"house": house, "judge": judge}


def _cloudflare_voice() -> str:
    from cloudflare_speech import TTS_VOICE

    return os.getenv("CLOUDFLARE_TTS_VOICE") or TTS_VOICE


def _cloudflare_speech() -> dict:
    """What both Cloudflare speech services are built with."""
    return {
        "token": _require("CLOUDFLARE_API_TOKEN", "SPEECH_PROVIDER=cloudflare"),
        "account": cloudflare_account(),
        "gateway": cloudflare_gateway(),
    }


def _set(**fields: str | None) -> dict:
    """Only the settings that were actually given; the rest keep the service's defaults."""
    return {name: value for name, value in fields.items() if value}


def make_stt():
    """The speech-to-text service for ``SPEECH_PROVIDER``."""
    provider = speech_provider()
    if provider == "openai":
        # The streaming service, not the transcribe-after-the-fact one. Its turn
        # detection is off by default, so the pipeline's local VAD still decides
        # when the speaker has stopped.
        from pipecat.services.openai.stt import OpenAIRealtimeSTTService

        return OpenAIRealtimeSTTService(
            api_key=_require("OPENAI_API_KEY", "SPEECH_PROVIDER=openai"),
            settings=OpenAIRealtimeSTTService.Settings(**_set(model=os.getenv("OPENAI_STT_MODEL"))),
        )
    if provider == "local":
        from pipecat.services.moonshine.stt import MoonshineSTTService

        return MoonshineSTTService()
    if provider == "cloudflare":
        from cloudflare_speech import CloudflareSTTService

        return CloudflareSTTService(
            **_cloudflare_speech(), **_set(model=os.getenv("CLOUDFLARE_STT_MODEL"))
        )
    from pipecat.services.gradium.stt import GradiumSTTService

    return GradiumSTTService(api_key=_require("GRADIUM_API_KEY", "SPEECH_PROVIDER=gradium"))


def make_tts():
    """The text-to-speech service for ``SPEECH_PROVIDER``."""
    provider = speech_provider()
    if provider == "openai":
        from pipecat.services.openai.tts import OpenAITTSService

        return OpenAITTSService(
            api_key=_require("OPENAI_API_KEY", "SPEECH_PROVIDER=openai"),
            settings=OpenAITTSService.Settings(
                **_set(model=os.getenv("OPENAI_TTS_MODEL"), voice=os.getenv("OPENAI_TTS_VOICE"))
            ),
        )
    if provider == "local":
        from pipecat.services.kokoro.tts import KokoroTTSService

        return KokoroTTSService(settings=KokoroTTSService.Settings(voice=LOCAL_HOUSE_VOICE))
    if provider == "cloudflare":
        from cloudflare_speech import CloudflareTTSService

        return CloudflareTTSService(
            **_cloudflare_speech(),
            voice=_cloudflare_voice(),
            **_set(model=os.getenv("CLOUDFLARE_TTS_MODEL")),
        )
    from pipecat.services.gradium.tts import GradiumTTSService

    return GradiumTTSService(
        api_key=_require("GRADIUM_API_KEY", "SPEECH_PROVIDER=gradium"),
        settings=GradiumTTSService.Settings(
            voice=os.getenv("GRADIUM_VOICE_ID", GRADIUM_HOUSE_VOICE),
        ),
    )
