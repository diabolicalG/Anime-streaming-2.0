"""Contract tests for ShivraAPI (AniList mocked, WCOStream mocked).

Run from services/shivra-api/:  python3 -m pytest tests -q
Covers the standardized envelope {success, data, error} and the
explicit stream-failure contract (verified=False -> HTTP 404).
"""

import os
import sys
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import main  # noqa: E402
from scrapers.wco_scraper import StreamResult  # noqa: E402


ANIME = {
    "mal_id": 20,
    "title": "NARUTO",
    "title_japanese": "NARUTO",
    "synopsis": "A ninja story.",
    "images": {"jpg": {"image_url": "https://example.com/naruto.jpg"}},
    "score": 8.0,
    "status": "Finished Airing",
    "type": "tv",
    "episodes": 220,
    "duration": "23 min per ep",
    "year": 2002,
    "season": "fall",
    "genres": [{"mal_id": "Action", "name": "Action", "description": None}],
    "studios": [{"mal_id": 1, "name": "Studio Pierrot"}],
    "source": "MANGA",
    "trailer": None,
}

EPISODE = {
    "mal_id": 1,
    "number": 1,
    "title": "Episode 1",
    "synopsis": None,
    "duration": "24 min",
    "aired": {"iso": "2002-10-03T00:00:00+00:00"},
    "images": {"jpg": {"image_url": None}},
    "filler": False,
    "preview": False,
}


def paginated():
    return {
        "data": [ANIME],
        "pagination": {
            "page": 1,
            "last_visible_page": 1,
            "items": {"count": 1, "total": 1, "per_page": 20},
        },
    }


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(main.anilist, "fetch_genres", AsyncMock(return_value={"data": [ANIME["genres"][0]]}))
    monkeypatch.setattr(httpx.AsyncClient, "head", AsyncMock(return_value=httpx.Response(200)))
    monkeypatch.setattr(main.anilist, "search_anime", AsyncMock(return_value=paginated()))
    monkeypatch.setattr(main.anilist, "fetch_anime_list", AsyncMock(return_value=paginated()))
    monkeypatch.setattr(main.anilist, "fetch_top_anime", AsyncMock(return_value=paginated()))
    monkeypatch.setattr(main.anilist, "fetch_anime", AsyncMock(return_value={"data": ANIME}))
    monkeypatch.setattr(main.anilist, "fetch_episodes", AsyncMock(return_value={"data": [EPISODE]}))
    return TestClient(main.app)


def test_health_envelope(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["success"] is True
    assert body["error"] is None
    assert body["data"]["service"] == "shivra-api"
    assert body["data"]["checks"]["anilist"] == "ok"
    assert "wco" in body["data"]["checks"]


def test_search_envelope(client):
    r = client.get("/search", params={"q": "Naruto"})
    assert r.status_code == 200
    body = r.json()
    assert body["success"] is True
    assert body["error"] is None
    assert body["data"]["animes"][0]["title"] == "NARUTO"
    assert body["data"]["animes"][0]["coverImage"]


def test_anime_detail_envelope(client):
    r = client.get("/anime/20")
    assert r.status_code == 200
    body = r.json()
    assert body["success"] is True
    assert body["error"] is None
    assert body["data"]["title"] == "NARUTO"
    assert body["data"]["id"] == "20"


def test_episodes_envelope(client):
    r = client.get("/anime/20/episodes")
    assert r.status_code == 200
    body = r.json()
    assert body["success"] is True
    assert body["error"] is None
    assert body["data"][0]["number"] == 1


def test_stream_verified(client, monkeypatch):
    monkeypatch.setattr(
        main.wco,
        "extract_stream_url",
        AsyncMock(return_value=StreamResult(url="https://embed.example.com/x", verified=True)),
    )
    r = client.get("/anime/20/stream/1")
    assert r.status_code == 200
    body = r.json()
    assert body["success"] is True
    assert body["error"] is None
    assert body["data"]["verified"] is True
    assert body["data"]["streamUrl"].startswith("http")


def test_stream_unverified_is_404(client, monkeypatch):
    monkeypatch.setattr(
        main.wco,
        "extract_stream_url",
        AsyncMock(
            return_value=StreamResult(
                url="https://stream.crackers.world/20/1/1080p", verified=False
            )
        ),
    )
    r = client.get("/anime/20/stream/1")
    assert r.status_code == 404
    body = r.json()
    assert body["success"] is False
    assert body["data"] is None
    assert body["error"] == "Stream not found or unverified"


def test_anime_not_found_envelope(client, monkeypatch):
    monkeypatch.setattr(
        main.anilist,
        "fetch_anime",
        AsyncMock(side_effect=httpx.HTTPError("Anime not found")),
    )
    r = client.get("/anime/99999999")
    assert r.status_code == 404
    body = r.json()
    assert body["success"] is False
    assert body["data"] is None
    assert body["error"]


def test_pagination_bounds_are_enforced(client):
    response = client.get("/search", params={"q": "Naruto", "limit": 500})
    assert response.status_code == 422
    body = response.json()
    assert body["success"] is False
    assert body["error"] == "Invalid request parameters"


def test_stream_quality_is_validated(client):
    response = client.get("/anime/20/stream/1", params={"quality": "8k"})
    assert response.status_code == 422
    assert response.json()["success"] is False


def test_anime_id_namespace_is_forwarded(client, monkeypatch):
    fetch = AsyncMock(return_value={"data": ANIME})
    monkeypatch.setattr(main.anilist, "fetch_anime", fetch)
    response = client.get("/anime/20", params={"id_type": "anilist"})
    assert response.status_code == 200
    fetch.assert_awaited_once_with("20", id_type="anilist")
