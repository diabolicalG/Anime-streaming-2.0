import time
from typing import Dict


class CircuitBreaker:
    def __init__(self, failure_threshold: int = 5, cooldown_seconds: int = 30):
        self.failure_threshold = failure_threshold
        self.cooldown_seconds = cooldown_seconds
        self.state = "closed"  # closed, open, half-open
        self.consecutive_failures = 0
        self.opened_at = None

    def record_success(self):
        self.consecutive_failures = 0
        self.state = "closed"
        self.opened_at = None

    def record_failure(self):
        self.consecutive_failures += 1
        if self.consecutive_failures >= self.failure_threshold:
            self.state = "open"
            self.opened_at = time.monotonic()

    def allow_request(self) -> bool:
        if self.state == "closed":
            return True
        if self.state == "open":
            if self.opened_at and (time.monotonic() - self.opened_at) >= self.cooldown_seconds:
                self.state = "half-open"
                return True
            return False
        # half-open
        return True

    def to_dict(self):
        return {"state": self.state, "consecutiveFailures": self.consecutive_failures}
