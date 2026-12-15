import os
import logging
from dotenv import load_dotenv

load_dotenv()
logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Path, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import httpx
import asyncio
from typing import Optional, List, Dict, Any

from scrapers.anilist_client import AniListClient
from scrapers.wco_scraper import WCOStreamScraper
from scrapers.transform import (
    transform_anime,
    transform_anime_list_paginated,
    transform_episode,
    transform_genre as _transform_genre,
)


@asynccontextmanager
async def lifespan(application: FastAPI):
    await anilist.start()
    await wco.start()
    try:
        yield
    finally:
        await wco.close()
        await anilist.close()


app = FastAPI(
    title="ShivraAPI",
    description="ShivraAPI - Anime data source and video stream scraper",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip()
        for origin in os.getenv("CORS_ORIGINS", "*").split(",")
        if origin.strip()
    ],
    allow_methods=["GET", "OPTIONS"],
    allow_headers=["Accept", "Content-Type", "Authorization"],
)

anilist = AniListClient()
wco = WCOStreamScraper()


# --------------------------------------------------------------------------
# Standard envelope (Step 2)
# --------------------------------------------------------------------------
def ok(data):
    """Return the standard success envelope. Handlers return it directly."""
    return {"success": True, "data": data, "error": None}


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"success": False, "data": None, "error": str(exc.detail)},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={"success": False, "data": None, "error": "Invalid request parameters"},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    # Keep internal diagnostics in server logs, never in client responses.
    logging.getLogger("shivra.api").exception(
        "Unhandled error for %s %s", request.method, request.url.path, exc_info=exc
    )
    return JSONResponse(
        status_code=500,
        content={"success": False, "data": None, "error": "Internal server error"},
    )


@app.get("/health")
async def health():
    """Health check.

    Choice: the service itself being up always returns HTTP 200 with the
    standard envelope. Upstream dependency state is reflected only inside
    ``data.checks`` (\"down\"/\"unreachable\"), never failing health solely
    because an upstream is down. Legacy ``status``/``service`` keys are
    duplicated at the top level for backwards compatibility, in addition to
    living inside ``data``.
    """

    async def _check_anilist() -> str:
        try:
            await asyncio.wait_for(anilist.fetch_genres(), timeout=4.0)
            return "ok"
        except Exception:
            return "down"

    async def _check_wco() -> str:
        base_url = getattr(wco, "base_url", None) or getattr(
            WCOStreamScraper, "WCO_BASE_URL", "https://www.wcostream.tv"
        )
        try:
            async with httpx.AsyncClient(
                timeout=3.0, follow_redirects=True
            ) as client:
                # Any HTTP response (even 403 from bot protection) means
                # the host is reachable; only transport errors are failures.
                await client.head(base_url)
            return "ok"
        except Exception:
            return "unreachable"

    anilist_status, wco_status = await asyncio.gather(
        _check_anilist(), _check_wco()
    )
    checks = {"anilist": anilist_status, "wco": wco_status}
    envelope = ok(
        {"status": "ok", "service": "shivra-api", "checks": checks}
    )
    # Backwards-compat: duplicate legacy keys at the top level.
    envelope["status"] = "ok"
    envelope["service"] = "shivra-api"
    return envelope


@app.get("/anime")
async def list_anime(
    status: Optional[str] = None,
    genres: Optional[str] = None,
    q: Optional[str] = None,
    page: int = Query(1, ge=1, le=500),
    limit: int = Query(20, ge=1, le=50),
):
    """Fetch anime list from AniList API."""
    try:
        result = await anilist.fetch_anime_list(
            status=status, genres=genres, q=q, page=page, limit=limit
        )
        paginated = transform_anime_list_paginated(result)
        paginated["page"] = page
        paginated["limit"] = limit
        return ok(paginated)
    except httpx.TimeoutException as e:
        raise HTTPException(status_code=504, detail="Upstream timeout") from e
    except httpx.ConnectError as e:
        raise HTTPException(status_code=503, detail="Upstream unavailable") from e
    except httpx.HTTPStatusError as e:
        if e.response is not None and e.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Anime not found") from e
        raise HTTPException(status_code=502, detail=str(e)) from e
    except httpx.HTTPError as e:
        if "not found" in str(e).lower():
            raise HTTPException(status_code=404, detail=str(e)) from e
        raise HTTPException(status_code=502, detail=str(e)) from e


@app.get("/anime/{anime_id}")
async def get_anime(
    anime_id: str,
    id_type: str = Query("auto", pattern="^(auto|mal|anilist)$"),
):
    """Fetch anime details; id_type disambiguates MAL and AniList identifiers."""
    try:
        result = await anilist.fetch_anime(anime_id, id_type=id_type)
        anime = transform_anime(result["data"])
        return ok(anime)
    except httpx.TimeoutException as e:
        raise HTTPException(status_code=504, detail="Upstream timeout") from e
    except httpx.ConnectError as e:
        raise HTTPException(status_code=503, detail="Upstream unavailable") from e
    except httpx.HTTPStatusError as e:
        if e.response is not None and e.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Anime not found") from e
        raise HTTPException(status_code=502, detail=str(e)) from e
    except httpx.HTTPError as e:
        if "not found" in str(e).lower():
            raise HTTPException(status_code=404, detail=str(e)) from e
        raise HTTPException(status_code=502, detail=str(e)) from e


@app.get("/anime/{anime_id}/episodes")
async def get_episodes(
    anime_id: str,
    id_type: str = Query("auto", pattern="^(auto|mal|anilist)$"),
):
    """Fetch episode metadata with an explicit optional ID namespace."""
    try:
        result = await anilist.fetch_episodes(anime_id, id_type=id_type)
        episodes = result["data"]
        mapped = [
            transform_episode(ep, anime_id, idx)
            for idx, ep in enumerate(episodes or [])
        ]
        return ok(mapped)
    except httpx.TimeoutException as e:
        raise HTTPException(status_code=504, detail="Upstream timeout") from e
    except httpx.ConnectError as e:
        raise HTTPException(status_code=503, detail="Upstream unavailable") from e
    except httpx.HTTPStatusError as e:
        if e.response is not None and e.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Anime not found") from e
        raise HTTPException(status_code=502, detail=str(e)) from e
    except httpx.HTTPError as e:
        if "not found" in str(e).lower():
            raise HTTPException(status_code=404, detail=str(e)) from e
        raise HTTPException(status_code=502, detail=str(e)) from e


@app.get("/anime/{anime_id}/stream/{episode}")
async def get_stream(
    anime_id: str,
    episode: int = Path(..., ge=1, le=10000),
    quality: str = Query("1080p", pattern="^(360p|480p|720p|1080p)$"),
):
    """Scrape video stream URL from WCOStream.

    Only an extracted provider embed/media URL is returned as success.
    This confirms extraction, NOT actual playback or media decoding.
    Guessed fallback URLs are never returned as successful results.
    """
    try:
        stream_result = await wco.extract_stream_url(
            anime_id, episode, quality, anilist_client=anilist
        )
    except HTTPException:
        raise
    except Exception:
        # Unexpected failures -> 500 envelope (via this handler), not 502.
        raise HTTPException(status_code=500, detail="Internal server error")

    if not getattr(stream_result, "verified", False) or not getattr(
        stream_result, "url", None
    ):
        raise HTTPException(
            status_code=404, detail="Stream not found or unverified"
        )

    return ok(
        {
            "streamUrl": stream_result.url,
            "verified": True,
            "verificationLevel": getattr(stream_result, "verification_level", "embed_discovered"),
            "quality": quality,
            "animeId": anime_id,
            "episode": episode,
        }
    )


@app.get("/search")
async def search(
    q: str = Query(..., min_length=1, max_length=100),
    page: int = Query(1, ge=1, le=500),
    limit: int = Query(20, ge=1, le=50),
):
    """Search anime via AniList API."""
    try:
        result = await anilist.search_anime(q, page=page, limit=limit)
        paginated = transform_anime_list_paginated(result)
        pag = result.get("pagination") or {}
        pag_items = pag.get("items") or {}
        total = pag_items.get("total")
        if total is None:
            total = pag_items.get("count", len(result.get("data") or []))
        last_page = pag.get("last_visible_page", page)
        return ok(
            {
                "animes": paginated["items"],
                "total": total,
                "page": page,
                "hasNext": page < last_page,
            }
        )
    except httpx.TimeoutException as e:
        raise HTTPException(status_code=504, detail="Upstream timeout") from e
    except httpx.ConnectError as e:
        raise HTTPException(status_code=503, detail="Upstream unavailable") from e
    except httpx.HTTPStatusError as e:
        if e.response is not None and e.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Anime not found") from e
        raise HTTPException(status_code=502, detail=str(e)) from e
    except httpx.HTTPError as e:
        if "not found" in str(e).lower():
            raise HTTPException(status_code=404, detail=str(e)) from e
        raise HTTPException(status_code=502, detail=str(e)) from e


@app.get("/top")
async def get_top(
    page: int = Query(1, ge=1, le=500),
    limit: int = Query(50, ge=1, le=50),
):
    """Fetch top/popular anime from AniList API."""
    try:
        result = await anilist.fetch_top_anime(page=page, limit=limit)
        paginated = transform_anime_list_paginated(result)
        paginated["page"] = page
        paginated["limit"] = limit
        return ok(paginated)
    except httpx.TimeoutException as e:
        raise HTTPException(status_code=504, detail="Upstream timeout") from e
    except httpx.ConnectError as e:
        raise HTTPException(status_code=503, detail="Upstream unavailable") from e
    except httpx.HTTPStatusError as e:
        if e.response is not None and e.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Anime not found") from e
        raise HTTPException(status_code=502, detail=str(e)) from e
    except httpx.HTTPError as e:
        if "not found" in str(e).lower():
            raise HTTPException(status_code=404, detail=str(e)) from e
        raise HTTPException(status_code=502, detail=str(e)) from e


@app.get("/genres")
async def get_genres():
    """Fetch the list of anime genres from AniList API."""
    try:
        result = await anilist.fetch_genres()
        mapped = [_transform_genre(g, idx) for idx, g in enumerate(result.get("data", []) or [])]
        return ok(mapped)
    except httpx.TimeoutException as e:
        raise HTTPException(status_code=504, detail="Upstream timeout") from e
    except httpx.ConnectError as e:
        raise HTTPException(status_code=503, detail="Upstream unavailable") from e
    except httpx.HTTPStatusError as e:
        if e.response is not None and e.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Anime not found") from e
        raise HTTPException(status_code=502, detail=str(e)) from e
    except httpx.HTTPError as e:
        if "not found" in str(e).lower():
            raise HTTPException(status_code=404, detail=str(e)) from e
        raise HTTPException(status_code=502, detail=str(e)) from e


@app.get("/schedule")
async def get_schedule(day: Optional[str] = None):
    """Fetch weekly schedule from AniList API, optionally filtered by day."""
    try:
        result = await anilist.fetch_schedule(day=day)
        raw_schedule = result.get("data") or {}
        transformed_schedule: Dict[str, Any] = {}
        for day_name, anime_list in raw_schedule.items():
            if isinstance(anime_list, list):
                transformed_schedule[day_name] = [
                    transform_anime(a) for a in anime_list if isinstance(a, dict)
                ]
            else:
                transformed_schedule[day_name] = anime_list
        return ok(transformed_schedule)
    except httpx.TimeoutException as e:
        raise HTTPException(status_code=504, detail="Upstream timeout") from e
    except httpx.ConnectError as e:
        raise HTTPException(status_code=503, detail="Upstream unavailable") from e
    except httpx.HTTPStatusError as e:
        if e.response is not None and e.response.status_code == 404:
            raise HTTPException(status_code=404, detail="Anime not found") from e
        raise HTTPException(status_code=502, detail=str(e)) from e
    except httpx.HTTPError as e:
        if "not found" in str(e).lower():
            raise HTTPException(status_code=404, detail=str(e)) from e
        raise HTTPException(status_code=502, detail=str(e)) from e


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=int(os.getenv("PORT", "8005")), reload=False)
