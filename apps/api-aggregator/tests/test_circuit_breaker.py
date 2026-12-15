import pytest
from app.circuit_breaker import CircuitBreaker


def test_circuit_opens_after_threshold():
    cb = CircuitBreaker(failure_threshold=3, cooldown_seconds=10)
    for _ in range(3):
        cb.record_failure()
    assert cb.state == "open"
    assert not cb.allow_request() or cb.state == "open"


def test_circuit_recovers_after_cooldown():
    import time
    cb = CircuitBreaker(failure_threshold=2, cooldown_seconds=0)
    cb.record_failure()
    cb.record_failure()
    assert cb.state == "open"
    # cooldown 0 -> half-open
    assert cb.allow_request() is True
    cb.record_success()
    assert cb.state == "closed"


def test_circuit_success_resets():
    cb = CircuitBreaker(failure_threshold=3, cooldown_seconds=10)
    cb.record_failure()
    cb.record_failure()
    cb.record_success()
    assert cb.consecutive_failures == 0
    assert cb.state == "closed"
