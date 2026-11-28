"""A hard cap on a session's length, for a deployment someone else pays for: a
forgotten tab streams the microphone to speech-to-text for as long as it stays
connected, and room noise keeps the idle timeout from ever firing.

``ARMCHAIR_MAX_SESSION_MINUTES`` sets it. Unset, as it is locally, there is none.
"""

import asyncio
import math
import os

VARIABLE = "ARMCHAIR_MAX_SESSION_MINUTES"
TIME_LIMIT = {"type": "session_lost", "reason": "time_limit"}


def max_seconds() -> float | None:
    """The cap in seconds, or None when none was asked for."""
    value = os.getenv(VARIABLE, "").strip()
    if not value:
        return None
    try:
        minutes = float(value)
    except ValueError:
        minutes = math.nan
    if not math.isfinite(minutes) or minutes <= 0:
        raise ValueError(f"{VARIABLE}={value!r}: expected a positive number of minutes")
    return minutes * 60


async def end_session(worker, message: dict) -> bool:
    """Tell the arcade why, then end the session gracefully. Once per session,
    whoever asks first: the message travels the pipeline ahead of the EndFrame,
    so it reaches the client before the connection closes."""
    if getattr(worker, "_armchair_session_ended", False):
        return False
    worker._armchair_session_ended = True
    await worker.rtvi.send_server_message(message)
    await worker.stop_when_done()
    return True


def start(worker, seconds: float) -> asyncio.Task:
    """End the session when its time is up. Cancel the task if it ends sooner."""

    async def expire() -> None:
        await asyncio.sleep(seconds)
        await end_session(worker, TIME_LIMIT)

    return asyncio.create_task(expire())
