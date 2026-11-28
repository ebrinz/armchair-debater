"""The ways a client can reach the bot: WebRTC locally, the eval harness, and a
WebSocket for hosts that take no inbound UDP (Cloudflare Containers)."""

from pipecat.serializers.protobuf import ProtobufFrameSerializer
from pipecat.transports.websocket.fastapi import FastAPIWebsocketParams

import bot


def test_the_bot_offers_webrtc_the_eval_harness_and_a_websocket():
    assert set(bot.transport_params()) == {"webrtc", "eval", "websocket"}


def test_the_websocket_carries_audio_both_ways_as_protobuf():
    params = bot.transport_params()["websocket"]()

    assert isinstance(params, FastAPIWebsocketParams)
    assert params.audio_in_enabled is True
    assert params.audio_out_enabled is True
    assert isinstance(params.serializer, ProtobufFrameSerializer)
