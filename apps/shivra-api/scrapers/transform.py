"""Transform AniList/normalized responses into samren-typed objects."""

from typing import Any, Dict, List, Optional
import re


def _duration_to_minutes(duration: Any) -> int:
    """Parse a normalized duration string like '24 min per ep' into an integer minutes."""
    if not isinstance(duration, str) or not duration:
        return 0
    match = re.match(r"(\d+)", duration)
    if match:
        return int(match.group(1))
    return 0


_STATUS_MAP = {
    "Currently Airing": "ongoing",
    "Finished Airing": "completed",
    "Not yet aired": "tba",
    "Cancelled": "cancelled",
    "Hiatus": "hiatus",
}


def _map_status(status: Any) -> str:
    if not isinstance(status, str):
        return "unknown"
    return _STATUS_MAP.get(status, "unknown")


_TYPE_MAP = {
    "tv": "tv",
    "tv_short": "tv",
    "movie": "movie",
    "ova": "ova",
    "special": "special",
    "ona": "ona",
    "music": "music",
}


def _map_type(type_str: Any) -> str:
    if not isinstance(type_str, str):
        return "unknown"
    return _TYPE_MAP.get(type_str.lower(), "unknown")


def _normalize_season(season: Any) -> Optional[str]:
    if not isinstance(season, str):
        return None
    season_lower = season.lower()
    if season_lower in ("winter", "spring", "summer", "fall"):
        return season_lower
    return None


def _normalize_year(year: Any) -> int:
    if isinstance(year, (int, float)):
        return int(year)
    if isinstance(year, str):
        try:
            return int(year)
        except ValueError:
            return 0
    return 0


def transform_genre(genre: Dict[str, Any], idx: int = 0) -> Dict[str, Any]:
    return {
        "id": str(genre.get("mal_id", idx)),
        "name": genre.get("name", ""),
        "description": genre.get("description"),
    }


def transform_studio(studio: Dict[str, Any], idx: int = 0) -> Dict[str, Any]:
    return {
        "id": str(studio.get("mal_id", idx)),
        "name": studio.get("name", ""),
        "logo": studio.get("logo_url") or studio.get("logo"),
        "url": studio.get("url"),
    }


def transform_anime(anime: Dict[str, Any]) -> Dict[str, Any]:
    """Map a raw normalized anime object to the samren Anime shape."""
    images = anime.get("images") or {}
    jpg = images.get("jpg") or {}

    genres = [transform_genre(g, idx) for idx, g in enumerate(anime.get("genres") or [])]
    studios = [transform_studio(s, idx) for idx, s in enumerate(anime.get("studios") or [])]

    trailer = anime.get("trailer")
    trailer_url: Optional[str] = None
    trailer_site: Optional[str] = None
    if isinstance(trailer, dict):
        trailer_url = trailer.get("url")
        trailer_site = trailer.get("site") or trailer.get("source")

    duration_min = _duration_to_minutes(anime.get("duration"))
    year = anime.get("year") or anime.get("aired", {}).get("from")
    if year and not isinstance(year, int):
        if isinstance(year, str):
            try:
                year = int(year[:4])
            except (ValueError, TypeError):
                year = 0
    if not isinstance(year, int):
        year = 0

    description = (
        anime.get("synopsis")
        or anime.get("description")
        or anime.get("background")
        or ""
    )

    return {
        "id": str(anime.get("mal_id") or anime.get("anilist_id") or ""),
        "malId": anime.get("mal_id"),
        "anilistId": anime.get("anilist_id"),
        "title": anime.get("title", ""),
        "nativeTitle": anime.get("title_japanese"),
        "description": description,
        "coverImage": jpg.get("image_url") or jpg.get("large_image_url") or jpg.get("small_image_url") or "",
        "bannerImage": anime.get("banner_image"),
        "rating": anime.get("score") or 0,
        "status": _map_status(anime.get("status")),
        "type": _map_type(anime.get("type")),
        "episodes": anime.get("episodes") or 0,
        "duration": duration_min,
        "year": year,
        "season": _normalize_season(anime.get("season")),
        "genres": genres,
        "studios": studios,
        "tags": [],
        "source": anime.get("source", ""),
        "trailer": {"url": trailer_url, "site": trailer_site} if trailer_url else None,
        "createdAt": anime.get("created_at"),
        "updatedAt": anime.get("updated_at"),
    }


def transform_episode(episode: Dict[str, Any], anime_id: str, idx: int = 0) -> Dict[str, Any]:
    """Map a raw normalized episode object to the samren Episode shape."""
    duration = _duration_to_minutes(episode.get("duration")) or None

    aired = episode.get("aired")
    air_date: Optional[str] = None
    if isinstance(aired, dict):
        air_date = aired.get("iso") or aired.get("iso_8601")
    elif isinstance(aired, str):
        air_date = aired

    images = episode.get("images") or {}
    jpg = images.get("jpg") or {}
    image_url = jpg.get("image_url") or jpg.get("large_image_url") or episode.get("image")

    return {
        "id": str(episode.get("mal_id", idx)),
        "animeId": anime_id,
        "number": episode.get("number", idx + 1),
        "title": episode.get("title"),
        "description": episode.get("synopsis") or episode.get("description"),
        "thumbnail": image_url,
        "duration": duration,
        "isFiller": episode.get("filler", False),
        "isPreview": episode.get("preview", False),
        "airDate": air_date,
        "createdAt": episode.get("created_at"),
        "updatedAt": episode.get("updated_at"),
    }


def transform_anime_list(data: Any) -> List[Dict[str, Any]]:
    """Transform the ``data`` array of an anime list/search/top normalized response."""
    if not isinstance(data, list):
        return []
    return [transform_anime(item) for item in data if isinstance(item, dict)]


def transform_anime_list_paginated(response: Dict[str, Any]) -> Dict[str, Any]:
    """Transform a paginated normalized anime list/search/top into samren PaginatedResult."""
    raw_data = response.get("data") or []
    items = transform_anime_list(raw_data)

    pag = response.get("pagination") or {}
    pag_items = pag.get("items") or {}
    total = pag_items.get("total")
    if total is None:
        total = pag_items.get("count", len(items))
    last_page = pag.get("last_visible_page", 1)
    current_page = pag.get("page", 1)

    return {
        "items": items,
        "total": total,
        "page": current_page,
        "limit": pag_items.get("per_page", 20),
        "hasNext": current_page < last_page,
    }
