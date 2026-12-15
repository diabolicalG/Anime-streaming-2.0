from pydantic import BaseModel, Field
from typing import Any, Optional, List, Dict
from datetime import datetime


class ProviderHealth(BaseModel):
    status: str = "unknown"
    lastChecked: Optional[str] = None
    latencyMs: Optional[float] = None
    consecutiveFailures: int = 0


class CircuitBreaker(BaseModel):
    state: str = "closed"


class ProviderRecord(BaseModel):
    id: str
    name: str
    protocol: str = "rest"
    baseUrl: str
    authType: str = "none"
    capabilities: List[str] = []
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
    capabilities: List[str] = []
    priority: int = 5
    enabled: bool = True
    config: Dict[str, Any] = {}


class ProviderUpdate(BaseModel):
    name: Optional[str] = None
    protocol: Optional[str] = None
    baseUrl: Optional[str] = None
    authType: Optional[str] = None
    capabilities: Optional[List[str]] = None
    priority: Optional[int] = None
    enabled: Optional[bool] = None
    config: Optional[Dict[str, Any]] = None


class SecretCreate(BaseModel):
    keyName: str
    value: str


class AggregationRequest(BaseModel):
    providerIds: Optional[List[str]] = None
    strategy: str = Field(default="priority", pattern="^(union|priority|first-success|priority-merge)$")
    timeoutMs: Optional[int] = None
    allowPartial: bool = True
    failover: bool = False
    path: Optional[str] = None
    params: Dict[str, Any] = {}


class SourceInfo(BaseModel):
    provider: str
    endpoint: Optional[str] = None
    status: int = 0
    latencyMs: float = 0
    fields: List[str] = []
    note: Optional[str] = None


class AggregationResponse(BaseModel):
    data: Any = None
    sources: List[SourceInfo] = []
    aggregatedAt: str
    degraded: bool = False
    errors: List[Dict[str, Any]] = []


class LoginRequest(BaseModel):
    username: str
    password: str


class RefreshRequest(BaseModel):
    refreshToken: str


class TokenResponse(BaseModel):
    accessToken: str
    refreshToken: str
    tokenType: str = "bearer"
