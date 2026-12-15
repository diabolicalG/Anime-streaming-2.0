"""Regression tests for data integrity and defensive behaviour."""

import os
import sys
import asyncio

import httpx
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from scrapers.anilist_client import AniListClient
from scrapers.transform import transform_anime, transform_episode
from scrapers.wco_scraper import WCOStreamScraper


def test_transform_preserves_identifier_namespaces_and_banner():
    anime = transform_anime({
        "mal_id": None,
        "anilist_id": 123,
        "banner_image": "https://img.example/banner.jpg",
        "images": {"jpg": {"image_url": "https://img.example/cover.jpg"}},
        "status": "UnexpectedStatus",
        "type": "unexpected-format",
    })
    assert anime["id"] == "123"
    assert anime["malId"] is None
    assert anime["anilistId"] == 123
    assert anime["bannerImage"] == "https://img.example/banner.jpg"
    assert anime["status"] == "unknown"
    assert anime["type"] == "unknown"
    assert anime["createdAt"] is None


def test_episode_does_not_invent_duration_or_timestamps():
    episode = transform_episode({"number": 3}, "123")
    assert episode["duration"] is None
    assert episode["createdAt"] is None
    assert episode["updatedAt"] is None


def test_cache_returns_defensive_copies_and_is_bounded():
    client = AniListClient()
    client.CACHE_MAX_ENTRIES = 2
    client._cache_set("a", {"nested": [1]})
    result = client._cache_get("a")
    result["nested"].append(2)
    assert client._cache_get("a") == {"nested": [1]}
    client._cache_set("b", 2)
    client._cache_set("c", 3)
    assert len(client._cache) == 2
    assert client._cache_get("a") is None


def test_wco_rejects_non_http_and_private_destinations():
    assert not WCOStreamScraper._safe_external_url("javascript:alert(1)")
    assert not WCOStreamScraper._safe_external_url("http://127.0.0.1/admin")
    assert not WCOStreamScraper._safe_external_url("http://localhost/")
    assert WCOStreamScraper._safe_external_url("https://embed.example.org/player")


def test_genre_upstream_failure_is_not_converted_to_empty_success(monkeypatch):
    client = AniListClient()

    async def fail(*args, **kwargs):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(client, "_graphql", fail)
    with pytest.raises(httpx.ConnectError):
        asyncio.run(client.fetch_genres())


def test_schedule_upstream_failure_is_not_converted_to_empty_success(monkeypatch):
    client = AniListClient()

    async def fail(*args, **kwargs):
        raise httpx.TimeoutException("timeout")

    monkeypatch.setattr(client, "_graphql", fail)
    with pytest.raises(httpx.TimeoutException):
        asyncio.run(client.fetch_schedule())


def test_anime_identifier_namespace_is_part_of_cache_key():
    client = AniListClient()
    assert client._cache_key("anime", {"id": "123", "id_type": "mal"}) != (
        client._cache_key("anime", {"id": "123", "id_type": "anilist"})
    )


def test_transform_preserves_cancelled_and_tv_short_statuses():
    cancelled = transform_anime({"status": "Cancelled", "type": "tv_short"})
    assert cancelled["status"] == "cancelled"
    assert cancelled["type"] == "tv"


def test_anime_lookup_uses_requested_identifier_namespace(monkeypatch):
    client = AniListClient()
    captured = []

    async def fake_graphql(query, variables=None):
        captured.append(query)
        return {"Media": {
            "id": 987,
            "idMal": 123,
            "title": {"romaji": "Example"},
            "coverImage": {},
            "studios": {"nodes": []},
        }}

    monkeypatch.setattr(client, "_graphql", fake_graphql)
    asyncio.run(client.fetch_anime("987", id_type="anilist"))
    assert len(captured) == 1
    assert "Media(id: $id" in captured[0]
    assert "Media(idMal:" not in captured[0]


def test_schedule_uses_configured_timezone_and_omits_unknown_day(monkeypatch):
    from datetime import datetime, timezone

    monkeypatch.setenv("SCHEDULE_TIMEZONE", "Africa/Nairobi")
    client = AniListClient()
    airing = int(datetime(2026, 1, 1, 22, 30, tzinfo=timezone.utc).timestamp())

    async def fake_graphql(query, variables=None):
        return {"Page": {"media": [
            {
                "id": 1,
                "title": {"romaji": "Airing"},
                "coverImage": {},
                "studios": {"nodes": []},
                "nextAiringEpisode": {"airingAt": airing, "episode": 4},
            },
            {
                "id": 2,
                "title": {"romaji": "Unknown day"},
                "coverImage": {},
                "studios": {"nodes": []},
                "nextAiringEpisode": None,
            },
        ]}}

    monkeypatch.setattr(client, "_graphql", fake_graphql)
    schedule = asyncio.run(client.fetch_schedule())["data"]
    assert len(schedule["Friday"]) == 1
    assert schedule["Friday"][0]["nextAiringEpisode"] == 4
    assert all(item.get("title") != "Unknown day" for day in schedule.values() for item in day)
