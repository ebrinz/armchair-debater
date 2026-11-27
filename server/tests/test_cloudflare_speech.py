"""Speech on Cloudflare's bill: Deepgram's Nova-3 and Aura on Workers AI, reached
through the AI Gateway's websocket with the one Cloudflare token."""

from unittest.mock import AsyncMock

import pytest
from pipecat.frames.frames import InterimTranscriptionFrame, TranscriptionFrame
from websockets.datastructures import Headers
from websockets.exceptions import InvalidStatus
from websockets.http11 import Response
from websockets.protocol import State

from cloudflare_speech import (
    CloudflareSTTService,
    CloudflareTTSService,
    auth_headers,
    gateway_url,
)


def test_gateway_url_names_the_account_gateway_and_model():
    url = gateway_url(
        "acct123", "default", "@cf/deepgram/nova-3", encoding="linear16", sample_rate=16000
    )

    assert url == (
        "wss://gateway.ai.cloudflare.com/v1/acct123/default/workers-ai"
        "?model=%40cf%2Fdeepgram%2Fnova-3&encoding=linear16&sample_rate=16000"
    )


def test_auth_headers_carry_only_the_cloudflare_token():
    assert auth_headers("cf-token") == {"cf-aig-authorization": "Bearer cf-token"}


def stt() -> CloudflareSTTService:
    service = CloudflareSTTService(token="cf-token", account="acct123", gateway="default")
    service.push_frame = AsyncMock()
    return service


def tts() -> CloudflareTTSService:
    service = CloudflareTTSService(
        token="cf-token", account="acct123", gateway="default", voice="zeus", sample_rate=24000
    )
    service.push_frame = AsyncMock()
    return service


def result(transcript: str, final: bool) -> dict:
    return {
        "type": "Results",
        "is_final": final,
        "channel": {"alternatives": [{"transcript": transcript}]},
    }


def pushed(service) -> list:
    return [call.args[0] for call in service.push_frame.call_args_list]


async def test_a_final_result_is_a_transcription():
    service = stt()

    await service.handle_message(result("consciousness is what it is like", final=True))

    (frame,) = pushed(service)
    assert isinstance(frame, TranscriptionFrame)
    assert frame.text == "consciousness is what it is like"


async def test_an_interim_result_is_an_interim_transcription():
    service = stt()

    await service.handle_message(result("consciousness is", final=False))

    (frame,) = pushed(service)
    assert isinstance(frame, InterimTranscriptionFrame)
    assert frame.text == "consciousness is"


async def test_silence_and_other_messages_push_nothing():
    service = stt()

    await service.handle_message(result("", final=True))
    await service.handle_message({"type": "Metadata", "request_id": "x"})
    await service.handle_message({"type": "Results", "channel": {"alternatives": []}})

    assert pushed(service) == []


async def test_audio_is_sent_as_it_comes():
    service = stt()
    service._websocket = AsyncMock(state=State.OPEN)

    async for _ in service.run_stt(b"\x01\x02"):
        pass

    service._websocket.send.assert_awaited_once_with(b"\x01\x02")


async def test_stt_connects_to_the_gateway_with_the_cloudflare_token():
    service = stt()
    service._sample_rate = 16000
    service._websocket_connect = AsyncMock()

    await service._connect_websocket()

    (url,), kwargs = service._websocket_connect.call_args
    assert url == gateway_url(
        "acct123",
        "default",
        "@cf/deepgram/nova-3",
        encoding="linear16",
        sample_rate=16000,
        interim_results="true",
    )
    assert kwargs["additional_headers"] == {"cf-aig-authorization": "Bearer cf-token"}


async def test_tts_connects_to_the_gateway_with_the_voice_and_no_deepgram_key():
    service = tts()
    service._sample_rate = 24000
    service._websocket_connect = AsyncMock()

    await service._connect_websocket()

    (url,), kwargs = service._websocket_connect.call_args
    assert url == gateway_url(
        "acct123",
        "default",
        "@cf/deepgram/aura-1",
        speaker="zeus",
        encoding="linear16",
        sample_rate=24000,
    )
    assert kwargs["additional_headers"] == {"cf-aig-authorization": "Bearer cf-token"}


def refused(status: int) -> InvalidStatus:
    return InvalidStatus(Response(status, "Refused", Headers()))


@pytest.mark.parametrize("make", [stt, tts])
async def test_a_refused_token_names_the_variable_and_ends_the_service(make):
    service = make()
    service._sample_rate = 16000
    service._websocket_connect = AsyncMock(side_effect=refused(401))

    await service._connect_websocket()

    (frame,) = pushed(service)
    assert "CLOUDFLARE_API_TOKEN" in frame.error
    assert service.is_usable is False


@pytest.mark.parametrize("make", [stt, tts])
async def test_a_passing_connection_failure_leaves_the_service_usable(make):
    service = make()
    service._sample_rate = 16000
    service._websocket_connect = AsyncMock(side_effect=OSError("network is down"))

    await service._connect_websocket()

    (frame,) = pushed(service)
    assert "CLOUDFLARE_API_TOKEN" not in frame.error
    assert service.is_usable is True


async def test_an_idle_voice_is_kept_awake_with_a_blank_line():
    # Probed 2026-11-27: the gateway's Aura socket stops answering after about
    # five idle seconds while still looking open. KeepAlive is ignored and Flush
    # is rate-limited; a blank Speak is neither, and makes no sound.
    service = tts()
    service._websocket = AsyncMock(state=State.OPEN)

    await service.send_keepalive()

    service._websocket.send.assert_awaited_once_with('{"type": "Speak", "text": " "}')


async def test_a_closed_voice_is_not_sent_a_keepalive():
    service = tts()
    service._websocket = None
    await service.send_keepalive()  # must not raise

    service._websocket = AsyncMock(state=State.CLOSED)
    await service.send_keepalive()
    service._websocket.send.assert_not_awaited()
