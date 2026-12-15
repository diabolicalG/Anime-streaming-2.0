import httpx
import json
import os
from dotenv import load_dotenv

load_dotenv()
import time
import copy
from collections import OrderedDict
from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from typing import Any, Dict, List, Optional


class AniListClient:
    """Async client for the AniList GraphQL API."""

    BASE_URL = "https://graphql.anilist.co"
    TIMEOUT = 30.0
    CACHE_TTL = 3600.0
    CACHE_MAX_ENTRIES = 512

    MEDIA_FIELDS = """
    id
    idMal
    title { romaji english native }
    description(asHtml: false)
    coverImage { large medium }
    bannerImage
    episodes
    status
    format
    season
    seasonYear
    startDate { year }
    averageScore
    genres
    studios { nodes { id name } }
    trailer { id site }
    duration
    source
    nextAiringEpisode { airingAt episode }
    streamingEpisodes { title thumbnail url }
    """

    def __init__(self, timeout: Optional[float] = None):
        self.base_url = os.getenv("ANILIST_URL", "https://graphql.anilist.co")
        self.timeout = float(os.getenv("ANILIST_TIMEOUT", str(timeout if timeout is not None else AniListClient.TIMEOUT)))
        self.cache_ttl = float(os.getenv("ANILIST_CACHE_TTL", str(AniListClient.CACHE_TTL)))
        self.CACHE_TTL = self.cache_ttl
        self._cache: OrderedDict[str, tuple] = OrderedDict()
        self._http_client: Optional[httpx.AsyncClient] = None

    async def start(self) -> None:
        """Create a reusable HTTP client for connection pooling."""
        if self._http_client is None or self._http_client.is_closed:
            self._http_client = httpx.AsyncClient(
                timeout=self.timeout,
                limits=httpx.Limits(max_connections=30, max_keepalive_connections=10),
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )

    async def close(self) -> None:
        if self._http_client is not None and not self._http_client.is_closed:
            await self._http_client.aclose()
        self._http_client = None

    # ------------------------------------------------------------------ cache

    def _cache_key(self, name: str, params: Dict[str, Any]) -> str:
        return f"{name}:{json.dumps(params, sort_keys=True, default=str)}"

    def _cache_get(self, key: str) -> Optional[Any]:
        entry = self._cache.get(key)
        if not entry:
            return None
        expires_at, value = entry
        if time.monotonic() > expires_at:
            del self._cache[key]
            return None
        self._cache.move_to_end(key)
        return copy.deepcopy(value)

    def _cache_set(self, key: str, value: Any) -> None:
        self._cache[key] = (time.monotonic() + self.CACHE_TTL, copy.deepcopy(value))
        self._cache.move_to_end(key)
        while len(self._cache) > self.CACHE_MAX_ENTRIES:
            self._cache.popitem(last=False)

    # ------------------------------------------------------------------ http

    async def _graphql(self, query: str, variables: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        if self._http_client is None or self._http_client.is_closed:
            await self.start()
        response = await self._http_client.post(
            self.base_url,
            json={"query": query, "variables": variables or {}},
        )
        response.raise_for_status()
        try:
            payload = response.json()
        except ValueError as exc:
            raise httpx.DecodingError("AniList returned invalid JSON") from exc
        if not isinstance(payload, dict):
            raise httpx.DecodingError("AniList returned an unexpected response")
        if payload.get("errors"):
            raise httpx.HTTPError(f"AniList GraphQL error: {payload['errors']}")
        return payload.get("data") or {}

    # ------------------------------------------------------------------ mapping

    @staticmethod
    def _status_to_normalized(status: Optional[str]) -> str:
        mapping = {
            "FINISHED": "Finished Airing",
            "RELEASING": "Currently Airing",
            "NOT_YET_RELEASED": "Not yet aired",
            "CANCELLED": "Cancelled",
            "HIATUS": "Hiatus",
        }
        return mapping.get((status or "").upper(), "Unknown")

    @staticmethod
    def _media_to_normalized(media: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        if not isinstance(media, dict):
            return None
        title = media.get("title") or {}
        cover = media.get("coverImage") or {}
        trailer = media.get("trailer") or {}
        studios = (media.get("studios") or {}).get("nodes") or []
        genres = media.get("genres") or []
        start_year = (media.get("startDate") or {}).get("year")
        year = media.get("seasonYear") or start_year or 0
        season = (media.get("season") or "").lower() or None
        avg = media.get("averageScore")
        score = (avg / 10.0) if isinstance(avg, (int, float)) else None
        duration = media.get("duration")
        duration_str = f"{duration} min per ep" if duration else None
        mal_id = media.get("idMal")
        anilist_id = media.get("id")
        trailer_url = None
        trailer_site = None
        if trailer.get("id"):
            tid = trailer["id"]
            site = (trailer.get("site") or "").lower()
            if site == "youtube":
                trailer_url = f"https://www.youtube.com/watch?v={tid}"
            elif site == "dailymotion":
                trailer_url = f"https://www.dailymotion.com/video/{tid}"
            else:
                trailer_url = tid
            trailer_site = trailer.get("site")
        elif trailer.get("site"):
            trailer_site = trailer.get("site")

        img = cover.get("large") or cover.get("medium")
        return {
            "mal_id": mal_id,
            "anilist_id": anilist_id,
            "banner_image": media.get("bannerImage"),
            "title": title.get("romaji") or title.get("english") or title.get("native") or "",
            "title_english": title.get("english"),
            "title_romaji": title.get("romaji"),
            "title_japanese": title.get("native"),
            "synopsis": media.get("description"),
            "description": media.get("description"),
            "background": None,
            "images": {
                "jpg": {
                    "image_url": img,
                    "large_image_url": img,
                    "small_image_url": cover.get("medium") or img,
                }
            },
            "score": score,
            "status": AniListClient._status_to_normalized(media.get("status")),
            "type": (media.get("format") or "tv").lower(),
            "episodes": media.get("episodes"),
            "duration": duration_str,
            "year": year,
            "season": season,
            "genres": [{"mal_id": g, "name": g, "description": None} for g in genres],
            "studios": [{"mal_id": s.get("id"), "name": s.get("name")} for s in studios],
            "source": media.get("source"),
            "trailer": {"url": trailer_url, "site": trailer_site} if trailer_url else None,
            "created_at": None,
            "updated_at": None,
        }

    # ------------------------------------------------------------------ lists

    async def _fetch_list(
        self,
        page: int = 1,
        limit: int = 20,
        search: Optional[str] = None,
        status: Optional[str] = None,
        genres: Optional[List[str]] = None,
        sort: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        params = {
            "page": page, "limit": limit, "search": search,
            "status": status, "genre_in": genres, "sort": sort,
        }
        key = self._cache_key("list", params)
        cached = self._cache_get(key)
        if cached is not None:
            return cached

        status_var = None
        if status:
            mapping = {
                "airing": "RELEASING",
                "complete": "FINISHED",
                "completed": "FINISHED",
                "upcoming": "NOT_YET_RELEASED",
                "tba": "NOT_YET_RELEASED",
                "finished": "FINISHED",
                "releasing": "RELEASING",
            }
            status_var = mapping.get(status.lower(), status.upper() if status.isalpha() else None)

        args = ["type: ANIME"]
        variables = {"page": page, "perPage": limit}
        decls = ["$page: Int", "$perPage: Int"]
        if search:
            args.append("search: $search")
            variables["search"] = search
            decls.append("$search: String")
        if status_var:
            args.append("status: $status")
            variables["status"] = status_var
            decls.append("$status: MediaStatus")
        if genres:
            args.append("genre_in: $genre_in")
            variables["genre_in"] = genres
            decls.append("$genre_in: [String]")
        if sort:
            args.append("sort: $sort")
            variables["sort"] = sort
            decls.append("$sort: [MediaSort]")
        media_args = ", ".join(args)
        decl_str = ", ".join(decls)

        query = f"""
        query ({decl_str}) {{
          Page(page: $page, perPage: $perPage) {{
            pageInfo {{ total currentPage lastPage hasNextPage }}
            media({media_args}) {{
              {self.MEDIA_FIELDS}
            }}
          }}
        }}
        """
        data = await self._graphql(query, variables)
        page_data = data.get("Page") or {}
        page_info = page_data.get("pageInfo") or {}
        media_list = page_data.get("media") or []
        items = [self._media_to_normalized(m) for m in media_list]
        items = [x for x in items if x]
        total = page_info.get("total") or len(items)
        last_page = page_info.get("lastPage") or 1
        result = {
            "data": items,
            "pagination": {
                "page": page_info.get("currentPage") or page,
                "last_visible_page": last_page,
                "items": {
                    "count": len(items),
                    "total": total,
                    "per_page": limit,
                },
            },
        }
        self._cache_set(key, result)
        return result

    async def fetch_anime_list(
        self,
        status: Optional[str] = None,
        genres: Optional[str] = None,
        q: Optional[str] = None,
        page: int = 1,
        limit: int = 20,
    ) -> Dict[str, Any]:
        genre_list = None
        if genres:
            genre_list = [g.strip() for g in str(genres).split(",") if g.strip()]
        return await self._fetch_list(
            page=page, limit=limit, search=q, status=status, genres=genre_list,
        )

    async def fetch_top_anime(self, page: int = 1, limit: int = 50) -> Dict[str, Any]:
        return await self._fetch_list(page=page, limit=limit, sort=["POPULARITY_DESC"])

    async def search_anime(self, query: str, page: int = 1, limit: int = 20) -> Dict[str, Any]:
        return await self._fetch_list(page=page, limit=limit, search=query)

    # ------------------------------------------------------------------ single

    async def fetch_anime(self, anime_id: str, id_type: str = "auto") -> Dict[str, Any]:
        if id_type not in {"auto", "mal", "anilist"}:
            raise ValueError("id_type must be auto, mal, or anilist")
        key = self._cache_key("anime", {"id": anime_id, "id_type": id_type})
        cached = self._cache_get(key)
        if cached is not None:
            return cached

        try:
            aid = int(anime_id)
        except (TypeError, ValueError) as exc:
            raise httpx.HTTPError("Anime ID must be numeric") from exc

        media = None
        lookup_order = (
            ["idMal", "id"] if id_type == "auto"
            else (["idMal"] if id_type == "mal" else ["id"])
        )
        for identifier in lookup_order:
            query = f"""
            query (${identifier}: Int) {{
              Media({identifier}: ${identifier}, type: ANIME) {{ {self.MEDIA_FIELDS} }}
            }}
            """
            try:
                data = await self._graphql(query, {identifier: aid})
            except httpx.HTTPStatusError as exc:
                # AniList hard-404s unknown MAL ids instead of returning
                # null Media; fall through to the next identifier.
                if exc.response is not None and exc.response.status_code == 404:
                    continue
                raise
            media = data.get("Media")
            if media is not None:
                break

        if not media:
            raise httpx.HTTPError("Anime not found")

        result = {"data": self._media_to_normalized(media)}
        self._cache_set(key, result)
        return result

    async def fetch_episodes(self, anime_id: str, id_type: str = "auto") -> Dict[str, Any]:
        if id_type not in {"auto", "mal", "anilist"}:
            raise ValueError("id_type must be auto, mal, or anilist")
        key = self._cache_key("episodes", {"id": anime_id, "id_type": id_type})
        cached = self._cache_get(key)
        if cached is not None:
            return cached

        try:
            aid = int(anime_id)
        except (TypeError, ValueError) as exc:
            raise httpx.HTTPError("Anime ID must be numeric") from exc

        media = None
        lookup_order = (
            ["idMal", "id"] if id_type == "auto"
            else (["idMal"] if id_type == "mal" else ["id"])
        )
        for identifier in lookup_order:
            query = f"""
            query (${identifier}: Int) {{
              Media({identifier}: ${identifier}, type: ANIME) {{
                streamingEpisodes {{ title thumbnail url }}
                episodes
              }}
            }}
            """
            try:
                data = await self._graphql(query, {identifier: aid})
            except httpx.HTTPStatusError as exc:
                if exc.response is not None and exc.response.status_code == 404:
                    continue
                raise
            media = data.get("Media")
            if media is not None:
                break

        episodes = []
        if media:
            for idx, item in enumerate(media.get("streamingEpisodes") or []):
                episodes.append({
                    "mal_id": idx + 1,
                    "number": idx + 1,
                    "title": item.get("title"),
                    "synopsis": None,
                    "duration": None,
                    "aired": None,
                    "images": {"jpg": {"image_url": item.get("thumbnail")}},
                    "filler": False,
                    "preview": False,
                })
        result = {"data": episodes}
        self._cache_set(key, result)
        return result

    async def fetch_title(self, anime_id: str) -> Optional[str]:
        try:
            data = await self.fetch_anime(anime_id)
        except Exception:
            return None
        anime = data.get("data") or {}
        return anime.get("title")

    async def fetch_title_variants(self, anime_id: str) -> Dict[str, Any]:
        """All titles for one AniList entry (English first) plus movie flag.

        Used by the WCO scraper to try English/romaji slug variants of the
        *same* entry — never titles of a different entry.
        """
        try:
            # Stream lookups always carry AniList ids (never MAL ids).
            data = await self.fetch_anime(anime_id, id_type="anilist")
        except Exception:
            return {"titles": [], "is_movie": False}
        anime = data.get("data") or {}
        titles: List[str] = []
        for key in ("title_english", "title", "title_romaji", "title_japanese"):
            t = anime.get(key)
            if t and t not in titles:
                titles.append(t)
        return {
            "titles": titles,
            "is_movie": (anime.get("type") or "").lower() == "movie",
        }

    # ------------------------------------------------------------------ genres

    async def fetch_genres(self) -> Dict[str, Any]:
        key = self._cache_key("genres", {})
        cached = self._cache_get(key)
        if cached is not None:
            return cached
        query = "query { GenreCollection }"
        data = await self._graphql(query, {})
        genres = data.get("GenreCollection") or []
        result = {
            "data": [{"mal_id": idx, "name": g, "description": None} for idx, g in enumerate(genres)]
        }
        self._cache_set(key, result)
        return result

    # ------------------------------------------------------------------ schedule

    async def fetch_schedule(self, day: Optional[str] = None, page: int = 1) -> Dict[str, Any]:
        params = {"day": day, "page": page}
        key = self._cache_key("schedule", params)
        cached = self._cache_get(key)
        if cached is not None:
            return cached

        query = f"""
        query ($page: Int, $perPage: Int) {{
          Page(page: $page, perPage: $perPage) {{
            media(type: ANIME, status: RELEASING, sort: AIRING_AT) {{
              {self.MEDIA_FIELDS}
            }}
          }}
        }}
        """
        data = await self._graphql(query, {"page": page, "perPage": 50})
        page_data = data.get("Page") or {}
        media_list = page_data.get("media") or []

        days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
        grouped: Dict[str, List[Dict[str, Any]]] = {d: [] for d in days}
        for media in media_list:
            converted = self._media_to_normalized(media)
            if not converted:
                continue
            airing_at = (media.get("nextAiringEpisode") or {}).get("airingAt")
            if isinstance(airing_at, (int, float)):
                timezone_name = os.getenv("SCHEDULE_TIMEZONE", "UTC")
                try:
                    schedule_tz = ZoneInfo(timezone_name)
                except ZoneInfoNotFoundError:
                    schedule_tz = timezone.utc
                dt = datetime.fromtimestamp(airing_at, tz=schedule_tz)
                day_name = dt.strftime("%A")
                if day_name in grouped:
                    converted["nextAiringAt"] = dt.isoformat()
                    converted["nextAiringEpisode"] = (media.get("nextAiringEpisode") or {}).get("episode")
                    grouped[day_name].append(converted)
            # Unknown airing timestamps are omitted rather than assigned
            # an invented weekday.

        if day:
            target = day.strip().capitalize()
            # handle full day names case-insensitively
            for d in days:
                if d.lower() == day.strip().lower():
                    target = d
                    break
            result = {target: grouped.get(target, [])}
        else:
            result = grouped

        # main.py expects {"data": {...}}
        result = {"data": result}
        self._cache_set(key, result)
        return result
