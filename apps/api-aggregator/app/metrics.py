from prometheus_client import Counter, Histogram, Gauge, generate_latest, CONTENT_TYPE_LATEST

AGG_REQUESTS = Counter("aggregator_requests_total", "Total aggregation requests", ["strategy"])
PROVIDER_REQUESTS = Counter("provider_requests_total", "Provider requests", ["provider", "status"])
PROVIDER_LATENCY = Histogram("provider_latency_ms", "Provider latency ms", ["provider"])
CIRCUIT_STATE = Gauge("circuit_breaker_state", "Circuit breaker state (0 closed,1 open,2 half-open)", ["provider"])
CACHE_HITS = Counter("cache_hits_total", "Cache hits")


def metrics_text() -> str:
    return generate_latest().decode("utf-8")


def content_type() -> str:
    return CONTENT_TYPE_LATEST
