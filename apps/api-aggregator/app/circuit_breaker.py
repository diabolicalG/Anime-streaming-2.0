import time


class CircuitBreaker:
    """Circuit breaker with controlled half-open recovery.

    States:
      - closed: requests allowed; failures increment the counter.
      - open: requests rejected until cooldown elapses, then a single probe
        is admitted (half-open).
      - half-open: exactly one probe request admitted per cycle; all others
        rejected until the probe resolves.

    Failure classification:
      - Infrastructure failures (connection errors, timeouts, 5xx) count
        toward the threshold.
      - Expected client errors (401, 403, 404) do NOT count unless
        `count_client_errors=True`, since they are not proof of provider
        infrastructure failure.
    """

    CLIENT_ERROR_STATUSES = {401, 403, 404}

    def __init__(
        self,
        failure_threshold: int = 5,
        cooldown_seconds: int = 30,
        count_client_errors: bool = False,
    ):
        self.failure_threshold = failure_threshold
        self.cooldown_seconds = cooldown_seconds
        self.count_client_errors = count_client_errors
        self.state = "closed"  # closed, open, half-open
        self.consecutive_failures = 0
        self.opened_at = None  # monotonic timestamp (runtime timing)
        self.opened_at_wall = None  # time.time() timestamp (persisted to DB)
        # In half-open state exactly one probe request may be admitted per
        # recovery cycle; subsequent requests are rejected until the probe
        # resolves (prevents thundering herds on recovery).
        self._probe_consumed = False

    def record_success(self, is_health_check: bool = False):
        """Record a successful request.

        A successful actual request always closes the breaker. A successful
        health check alone does NOT reopen the breaker for execution — the
        provider must succeed on real requests to be considered usable.
        """
        self.consecutive_failures = 0
        if is_health_check and self.state == "open":
            # Health-check success is noted but does not auto-close for
            # execution; only a real successful request closes it.
            return
        self.state = "closed"
        self.opened_at = None
        self.opened_at_wall = None
        self._probe_consumed = False

    def record_failure(self, status: int | None = None):
        """Record a failure.

        Unless `count_client_errors` is set, 401/403/404 are treated as
        expected client errors and do not increment the failure counter.
        """
        if status is not None and status in self.CLIENT_ERROR_STATUSES and not self.count_client_errors:
            return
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

    def probe_resolved(self, success: bool):
        """Called when the half-open probe completes.

        success=True closes the breaker; success=False reopens it.
        """
        self._probe_consumed = False
        if success:
            self.state = "closed"
            self.consecutive_failures = 0
            self.opened_at = None
            self.opened_at_wall = None
        else:
            self.state = "open"
            self.consecutive_failures = self.failure_threshold
            self.opened_at = time.monotonic()
            self.opened_at_wall = time.time()

    def to_dict(self):
        return {"state": self.state, "consecutiveFailures": self.consecutive_failures}
