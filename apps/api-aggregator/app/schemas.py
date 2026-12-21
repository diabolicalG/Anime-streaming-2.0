from typing import Any

from pydantic import BaseModel, Field


class ProviderHealth(BaseModel):
    status: str = "unknown"
    lastChecked: str | None = None
    latencyMs: float | None = None
    consecutiveFailures: int = 0


class CircuitBreaker(BaseModel):
    state: str = "closed"


class ProviderRecord(BaseModel):
    id: str
    name: str
    protocol: str = "rest"
    baseUrl: str
    authType: str = "none"
    capabilities: list[str] = []
    priority: int = 5
    enabled: bool = True
    health: ProviderHealth = ProviderHealth()
    circuitBreaker: CircuitBreaker = CircuitBreaker()


class ProviderCreate(BaseModel):
    id: str
    name: str
    protocol: str = "rest"
    baseUrl: str
    authType: str = "none"
    capabilities: list[str] = []
    priority: int = 5
    enabled: bool = True
    config: dict[str, Any] = {}


class ProviderUpdate(BaseModel):
    name: str | None = None
    protocol: str | None = None
    baseUrl: str | None = None
    authType: str | None = None
    capabilities: list[str] | None = None
    priority: int | None = None
    enabled: bool | None = None
    config: dict[str, Any] | None = None


class SecretCreate(BaseModel):
    keyName: str
    value: str


class SecretResponse(BaseModel):
    keyName: str
    hasValue: bool


class EndpointBase(BaseModel):
    providerId: str
    path: str
    method: str = "GET"
    rateLimitRpm: int = 60
    timeoutMs: int = 5000
    schemaDef: dict[str, Any] = {}


class EndpointCreate(EndpointBase):
    id: str


class EndpointUpdate(BaseModel):
    path: str | None = None
    method: str | None = None
    rateLimitRpm: int | None = None
    timeoutMs: int | None = None
    schemaDef: dict[str, Any] | None = None


class EndpointRecord(EndpointBase):
    id: str


class AggregationRequest(BaseModel):
    providerIds: list[str] | None = None
    strategy: str = Field(default="priority", pattern="^(union|priority|first-success|priority-merge|concurrent|failover)$")
    timeoutMs: int | None = None
    allowPartial: bool = True
    failover: bool = False
    path: str | None = None
    params: dict[str, Any] = {}
    method: str = Field(default="GET", pattern="^(GET|POST|PUT|DELETE|PATCH)$")
    headers: dict[str, str] = {}
    body: Any = None
    requiredCapabilities: list[str] = []
    acceptableStatuses: list[int] | None = None
    maxProviders: int | None = None
    maxConcurrentProviders: int | None = None


class SourceInfo(BaseModel):
    provider: str
    endpoint: str | None = None
    status: int = 0
    latencyMs: float = 0
    fields: list[str] = []
    note: str | None = None


class AggregationResponse(BaseModel):
    data: Any = None
    sources: list[SourceInfo] = []
    aggregatedAt: str
    degraded: bool = False
    errors: list[dict[str, Any]] = []


class LoginRequest(BaseModel):
    username: str
    password: str


class RefreshRequest(BaseModel):
    refreshToken: str


class TokenResponse(BaseModel):
    accessToken: str
    refreshToken: str
    tokenType: str = "bearer"
