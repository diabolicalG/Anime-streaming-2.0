import pytest
from app.auth import authenticate, issue_tokens
from app.security import decode_token


def test_authenticate_valid():
    u = authenticate("admin", "admin")
    assert u is not None
    assert u["role"] == "admin"


def test_authenticate_invalid():
    assert authenticate("admin", "wrong") is None
    assert authenticate("nope", "admin") is None


def test_issue_tokens():
    access, refresh = issue_tokens("viewer")
    payload = decode_token(access)
    assert payload["sub"] == "viewer"
    assert payload["role"] == "viewer"
    rpayload = decode_token(refresh)
    assert rpayload["type"] == "refresh"
