"""Speech on Cloudflare's bill: Deepgram's models hosted on Workers AI, reached
through the AI Gateway's websocket with the one Cloudflare token.

The wire protocol is Deepgram's own, so text-to-speech is Pipecat's Deepgram
service with a different address and credential. Speech-to-text is written
here: Pipecat's Deepgram one connects through Deepgram's SDK, which cannot be
given this address or this header.

Probed 2026-11-27: Nova-3 and Aura-1 are served on this websocket; Aura-2 is
refused ("Unsupported websocket provider/model"), so Aura-1 is the default.
"""

import asyncio
import json
from collections.abc import AsyncGenerator
from urllib.parse import urlencode

from loguru import logger
from pipecat.frames.frames import Frame, InterimTranscriptionFrame, TranscriptionFrame
from pipecat.processors.frame_processor import FrameProcessorSetup
from pipecat.services.deepgram.tts import DeepgramTTSService
from pipecat.services.settings import STTSettings
from pipecat.services.stt_service import WebsocketSTTService
from pipecat.utils.time import time_now_iso8601
from websockets.exceptions import InvalidStatus
from websockets.protocol import State

STT_MODEL = "@cf/deepgram/nova-3"
TTS_MODEL = "@cf/deepgram/aura-1"
TTS_VOICE = "zeus"
KEEPALIVE_SECONDS = 3


def gateway_url(account: str, gateway: str, model: str, **params: str | int) -> str:
    """The AI Gateway websocket for a Workers AI model, with its query parameters."""
    query = urlencode({"model": model, **params})
    return f"wss://gateway.ai.cloudflare.com/v1/{account}/{gateway}/workers-ai?{query}"


def auth_headers(token: str) -> dict[str, str]:
    return {"cf-aig-authorization": f"Bearer {token}"}


def _refusal(error: Exception) -> str | None:
    """What to tell the owner when Cloudflare refuses the handshake outright, or
    None for a failure worth retrying. A refused credential will be refused
    again, so the service gives up and the session ends with this as its reason."""
    if isinstance(error, InvalidStatus) and 400 <= error.response.status_code < 500:
        return (
            f"Cloudflare refused the speech connection (HTTP {error.response.status_code}): "
            "check CLOUDFLARE_API_TOKEN (it needs Workers AI: Read and AI Gateway: Run), "
            "CLOUDFLARE_ACCOUNT_ID and the model name"
        )
    return None


class CloudflareSTTService(WebsocketSTTService):
    """Streaming speech-to-text: Nova-3 on Workers AI. The pipeline's own VAD and
    turn strategies decide when the speaker has stopped, as with every provider."""

    def __init__(self, *, token: str, account: str, gateway: str, model: str = STT_MODEL, **kwargs):
        super().__init__(settings=STTSettings(model=model, language=None), **kwargs)
        self._token = token
        self._account = account
        self._gateway = gateway
        self._receive_task = None

    def can_generate_metrics(self) -> bool:
        return True

    async def setup(self, setup: FrameProcessorSetup):
        await super().setup(setup)
        await self._connect()

    async def run_stt(self, audio: bytes) -> AsyncGenerator[Frame | None, None]:
        if self._websocket and self._websocket.state is State.OPEN:
            await self._websocket.send(audio)
        yield None

    async def _connect(self):
        await super()._connect()
        await self._connect_websocket()
        if self._websocket and not self._receive_task:
            self._receive_task = self.create_task(self._receive_task_handler(self._report_error))

    async def _disconnect(self):
        await super()._disconnect()
        if self._receive_task:
            await self.cancel_task(self._receive_task)
            self._receive_task = None
        await self._disconnect_websocket()

    async def _connect_websocket(self):
        try:
            if self._websocket and self._websocket.state is State.OPEN:
                return
            url = gateway_url(
                self._account,
                self._gateway,
                str(self._settings.model),
                encoding="linear16",
                sample_rate=self.sample_rate,
                interim_results="true",
            )
            self._websocket = await self._websocket_connect(
                url, additional_headers=auth_headers(self._token)
            )
            await self._call_event_handler("on_connected")
        except Exception as e:
            self._websocket = None
            refusal = _refusal(e)
            await self.push_error(
                error_msg=refusal or f"Unable to connect to Cloudflare speech-to-text: {e}",
                exception=e,
                force_treat_as_permanent=refusal is not None,
            )

    async def _disconnect_websocket(self):
        try:
            if self._websocket:
                if self._websocket.state is State.OPEN:
                    await self._websocket.send(json.dumps({"type": "CloseStream"}))
                await self._websocket.close()
        except Exception as e:
            logger.debug(f"{self}: error closing the websocket: {e}")
        finally:
            self._websocket = None
            await self._call_event_handler("on_disconnected")

    async def _send_keepalive(self, silence: bytes):
        # Deepgram's own keepalive, not silence: silence would be transcribed.
        if self._websocket:
            await self._websocket.send(json.dumps({"type": "KeepAlive"}))

    async def _receive_messages(self):
        if not self._websocket:
            raise Exception("Websocket not connected")
        async for message in self._websocket:
            if isinstance(message, bytes):
                continue
            try:
                data = json.loads(message)
            except json.JSONDecodeError:
                logger.warning(f"{self}: a message that is not JSON: {message[:200]}")
                continue
            await self.handle_message(data)

    async def handle_message(self, data: dict) -> None:
        """One message from Nova-3: a result becomes a transcription frame."""
        if data.get("type") != "Results":
            return
        alternatives = (data.get("channel") or {}).get("alternatives") or []
        transcript = alternatives[0].get("transcript", "") if alternatives else ""
        if not transcript:
            return
        frame_type = TranscriptionFrame if data.get("is_final") else InterimTranscriptionFrame
        await self.push_frame(
            frame_type(transcript, self._user_id, time_now_iso8601(), None, result=data)
        )


class CloudflareTTSService(DeepgramTTSService):
    """Streaming text-to-speech: Aura on Workers AI. Everything but where it
    connects, and with what, is Pipecat's Deepgram service."""

    def __init__(
        self,
        *,
        token: str,
        account: str,
        gateway: str,
        model: str = TTS_MODEL,
        voice: str = TTS_VOICE,
        **kwargs,
    ):
        super().__init__(api_key=token, settings=DeepgramTTSService.Settings(voice=voice), **kwargs)
        self._account = account
        self._gateway = gateway
        self._cloudflare_model = model
        self._keepalive_task = None

    async def _connect_websocket(self):
        try:
            if self._websocket and self._websocket.state is State.OPEN:
                return
            url = gateway_url(
                self._account,
                self._gateway,
                self._cloudflare_model,
                speaker=str(self._settings.voice),
                encoding=self._encoding,
                sample_rate=self.sample_rate,
            )
            self._websocket = await self._websocket_connect(
                url, additional_headers=auth_headers(self._api_key)
            )
            await self._call_event_handler("on_connected")
        except Exception as e:
            self._websocket = None
            refusal = _refusal(e)
            await self.push_error(
                error_msg=refusal or f"Unable to connect to Cloudflare text-to-speech: {e}",
                exception=e,
                force_treat_as_permanent=refusal is not None,
            )
            await self._call_event_handler("on_connection_error", f"{e}")

    async def _connect(self):
        await super()._connect()
        if self._websocket and not self._keepalive_task:
            self._keepalive_task = self.create_task(self._keepalive_loop(), f"{self}::keepalive")

    async def _disconnect(self):
        if self._keepalive_task:
            await self.cancel_task(self._keepalive_task)
            self._keepalive_task = None
        await super()._disconnect()

    async def _keepalive_loop(self):
        while True:
            await asyncio.sleep(KEEPALIVE_SECONDS)
            try:
                await self.send_keepalive()
            except Exception as e:
                logger.debug(f"{self}: keepalive failed: {e}")

    async def send_keepalive(self) -> None:
        """Keep an idle socket answering. Probed 2026-11-27: left idle for about
        five seconds it stops replying while still looking open, so the bot's
        next line would get no audio. KeepAlive is ignored and Flush is
        rate-limited; a blank Speak is neither, and makes no sound."""
        if self._websocket and self._websocket.state is State.OPEN:
            await self._websocket.send(json.dumps({"type": "Speak", "text": " "}))
