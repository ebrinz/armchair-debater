"""A deployed session has a hard length: a forgotten tab must not run up the bill."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

import session_cap


def test_no_cap_unless_asked(monkeypatch):
    monkeypatch.delenv("ARMCHAIR_MAX_SESSION_MINUTES", raising=False)
    assert session_cap.max_seconds() is None
    monkeypatch.setenv("ARMCHAIR_MAX_SESSION_MINUTES", "")
    assert session_cap.max_seconds() is None


def test_cap_in_minutes(monkeypatch):
    monkeypatch.setenv("ARMCHAIR_MAX_SESSION_MINUTES", "30")
    assert session_cap.max_seconds() == 1800.0


@pytest.mark.parametrize("value", ["0", "-5", "soon", "nan", "inf"])
def test_a_cap_that_is_not_a_positive_number_is_an_error(monkeypatch, value):
    monkeypatch.setenv("ARMCHAIR_MAX_SESSION_MINUTES", value)
    with pytest.raises(ValueError, match="ARMCHAIR_MAX_SESSION_MINUTES"):
        session_cap.max_seconds()


def fake_worker(calls: list):
    return SimpleNamespace(
        rtvi=SimpleNamespace(
            send_server_message=AsyncMock(side_effect=lambda m: calls.append(("told", m)))
        ),
        stop_when_done=AsyncMock(side_effect=lambda: calls.append(("ended",))),
    )


async def test_at_the_cap_the_arcade_is_told_then_the_session_ends_once():
    calls = []

    await session_cap.start(fake_worker(calls), 0.01)

    assert calls == [("told", {"type": "session_lost", "reason": "time_limit"}), ("ended",)]


async def test_a_cancelled_cap_does_nothing():
    calls = []
    task = session_cap.start(fake_worker(calls), 30)

    task.cancel()
    await asyncio.gather(task, return_exceptions=True)

    assert calls == []
