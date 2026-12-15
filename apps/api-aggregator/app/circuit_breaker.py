import time
from typing import Dict


class CircuitBreaker:
    def __init__(self, failure_threshold: int = 5, cooldown_seconds: int = 30):
        self.failure_threshold = failure_threshold
        self.cooldown_seconds = cooldown_seconds
        self.state = "closed"  # closed, open, half-open
        self.consecutive_failures = 0
        self.opened_at = None  # monotonic timestamp (runtime timing)
        self.opened_at_wall = None  # time.time() timestamp (persisted to DB)
        # In half-open state exactly one probe request may be admitted per
        # recovery cycle; subsequent requests are rejected until the probe
        # resolves (prevents thundering herds on recovery).
        self._probe_consumed = False

    def record_success(self):
        self.consecutive_failures = 0
        self.state = "closed"
        self.opened_at = None
        self.opened_at_wall = None
        self._probe_consumed = False

    def record_failure(self):
        self.consecutive_failures += 1
        if self.consecutive_failures >= self.failure_threshold:
            self.state = "open"
            self.opened_at = time.monotonic()
            self.opened_at_wall = time.time()
            self._probe_consumed = False

    def allow_request(self) -> bool:
        if self.state == "closed":
            return True
        if self.state == "open":
            if self.opened_at and (time.monotonic() - self.opened_at) >= self.cooldown_seconds:
                # This request becomes the single probe for the cycle.
                self.state = "half-open"
                self._probe_consumed = True
                return True
            return False
        # half-open: probe already in flight, reject the rest
        return False

    def to_dict(self):
        return {"state": self.state, "consecutiveFailures": self.consecutive_failures}
