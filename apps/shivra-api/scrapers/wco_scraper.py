import httpx
import os
import secrets
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()
from typing import Optional, Dict, Any, List
import logging
import re
import ipaddress
from urllib.parse import urljoin, urlparse, parse_qs

logger = logging.getLogger(__name__)


@dataclass
class StreamResult:
    """Result of a stream-URL lookup.

    ``verified`` is True only when the URL was actually scraped from a live
    page; False means it's a guessed fallback pattern with no confirmation
    it points at real, working content.
    """

    url: str
    verified: bool
    verification_level: str = "embed_discovered"


class WCOStreamScraper:
    """Async scraper for extracting video stream URLs from WCOStream and similar providers."""

    HEADERS = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/120.0.0.0 Safari/537.36"
        ),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5",
        "Referer": "https://www.wcostream.tv/",
    }

    WCO_BASE_URL = "https://www.wcostream.tv"

    # Alternative video hosts used as fallback
    FALLBACK_HOSTS = {
        "360p": "https://stream.crackers.world",
        "480p": "https://stream.crackers.world",
        "720p": "https://stream.crackers.world",
        "1080p": "https://stream.crackers.world",
    }

    def __init__(self, base_url: Optional[str] = None, timeout: Optional[float] = None):
        self.base_url = (base_url or os.getenv("WCO_BASE_URL", "https://www.wcostream.tv")).rstrip("/")
        self.timeout = float(os.getenv("WCO_TIMEOUT", str(timeout if timeout is not None else 15.0)))
        self._client: Optional[httpx.AsyncClient] = None

    async def start(self) -> None:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                timeout=self.timeout,
                headers=self.HEADERS,
                follow_redirects=True,
                limits=httpx.Limits(max_connections=15, max_keepalive_connections=5),
            )

    async def close(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
        self._client = None

    @staticmethod
    def _safe_external_url(url: str) -> bool:
        """Accept only absolute HTTP(S) URLs with public destinations."""
        try:
            parsed = urlparse(url)
            if parsed.scheme not in {"http", "https"} or not parsed.hostname:
                return False
            host = parsed.hostname.lower()
            if host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
                return False
            try:
                address = ipaddress.ip_address(host)
            except ValueError:
                return True
            return address.is_global
        except (TypeError, ValueError):
            return False

    @staticmethod
    def slugify(title: str) -> str:
        """Convert an anime title into a URL-safe slug.

        Examples:
            "One Piece"              -> "one-piece"
            "Naruto: Shippuden"      -> "naruto-shippuden"
            "My Hero Academia"       -> "my-hero-academia"
        """
        slug = re.sub(r"[^a-zA-Z0-9\s-]", "", title.lower())
        slug = re.sub(r"[\s_]+", "-", slug)
        return slug.strip("-")

    def build_episode_url(self, slug: str, episode: int) -> str:
        """Construct a WCOStream episode page URL from a slug and episode number."""
        return f"{self.base_url}/{slug}-episode-{episode}-english-dubbed/"

    async def extract_wco_embed_link(self, episode_url: str) -> Optional[str]:
        """Extract the WCOStream embed iframe source for a given episode URL.

        Mirrors the conceptual snippet:
            iframe = soup.find('iframe', id='cizgi-film-izle')
        """
        if not self._safe_external_url(episode_url):
            logger.warning("Rejected unsafe episode URL")
            return None
        if self._client is None or self._client.is_closed:
            await self.start()
        try:
            response = await self._client.get(episode_url)
        except httpx.HTTPError:
            return None

        if response.status_code != 200:
            logger.warning(
                "Non-200 status for %s (status=%s)", episode_url, response.status_code
            )
            return None

        html = response.text

        # Parse synchronously (BeautifulSoup is CPU-bound, fast enough to run in-thread)
        from bs4 import BeautifulSoup

        soup = BeautifulSoup(html, "html.parser")

        # Primary: look for the known iframe by ID
        iframe_tag = soup.find("iframe", id="cizgi-film-izle")
        if iframe_tag:
            src = iframe_tag.get("src")
            if src:
                logger.info("Found embed via iframe#id: %s", src)
                return self._resolve_relative_url(src)

        # Movie pages expose the embed via schema.org meta instead of an
        # iframe tag: <meta itemprop="embedURL" content="...">
        meta_tag = soup.find("meta", attrs={"itemprop": "embedURL"})
        if meta_tag:
            content = meta_tag.get("content")
            if content:
                logger.info("Found embed via meta[embedURL]: %s", content)
                return self._resolve_relative_url(content)

        # Fallback patterns: any iframe containing 'embed' or 'player'
        for iframe in soup.find_all("iframe"):
            src = iframe.get("src", "")
            if "embed" in src or "player" in src:
                logger.info("Found embed via fallback iframe: %s", src)
                return self._resolve_relative_url(src)

        # Search for video source tags
        video_tag = soup.find("video")
        if video_tag:
            source = video_tag.find("source")
            if source and source.get("src"):
                logger.info("Found embed via <video><source>: %s", source["src"])
                return self._resolve_relative_url(source["src"])

        # Look for direct .mp4 / .m3u8 / .mkv links in the page
        for a_tag in soup.find_all("a", href=True):
            href = a_tag["href"]
            if href.endswith((".mp4", ".m3u8", ".mkv")):
                logger.info("Found direct video link: %s", href)
                return self._resolve_relative_url(href)

        logger.warning("No embed link found for %s", episode_url)
        return None

    _MEDIA_URL_RE = re.compile(r"https?://[^\s\"'<>]+\.(?:m3u8|mp4)(?:\?[^\s\"'<>]*)?")
    _MEDIA_EXT_RE = re.compile(r"\.(?:m3u8|mp4)(?:\?|$)", re.IGNORECASE)

    def _extract_media_url(self, html: str, base_url: str) -> Optional[str]:
        """Pull a direct media (m3u8/mp4) URL out of a player page."""
        candidates: List[str] = []

        for m in re.finditer(
            r'<meta[^>]+property=["\']og:video(?::secure_url)?["\'][^>]+content=["\']([^"\']+)["\']',
            html,
            re.IGNORECASE,
        ):
            candidates.append(m.group(1))
        for m in re.finditer(
            r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:video(?::secure_url)?["\']',
            html,
            re.IGNORECASE,
        ):
            candidates.append(m.group(1))

        candidates.extend(self._MEDIA_URL_RE.findall(html))

        # JS player config: {file: "..."} / source: "..."
        for m in re.finditer(r'''(?:file|source|url)\s*:\s*["']([^"']+)["']''', html):
            candidates.append(m.group(1))

        seen = set()
        for cand in candidates:
            resolved = self._resolve_relative_url(cand)
            if not resolved or resolved in seen:
                continue
            seen.add(resolved)
            if not self._MEDIA_EXT_RE.search(resolved):
                continue
            if ".m3u8" in resolved:
                return resolved
            # Keep first mp4 as fallback if no m3u8 appears later.
            if not any(".m3u8" in c for c in candidates):
                return resolved
        return None

    async def _resolve_direct_media(self, embed_url: str) -> Optional[str]:
        """Resolve an embed page URL to a direct media URL when possible.

        The embed host serves an announcement gate first; its inline script
        beacons POST /ad-verify {nonce,status,id} and then navigates to
        video-js-old.php?<same>&n=<nonce>, whose player page used to carry
        the media URL. We replay exactly that server-side flow. When the
        host refuses (bot wall / announcement), returns None and the caller
        keeps the embed URL — never a guessed media URL.
        """
        if self._MEDIA_EXT_RE.search(embed_url):
            return embed_url
        if self._client is None or self._client.is_closed:
            return None

        parsed = urlparse(embed_url)
        if parsed.scheme not in ("http", "https"):
            return None

        headers = {"Referer": f"{self.base_url}/"}

        # 1) Media may already be in the embed page itself.
        try:
            resp = await self._client.get(embed_url, headers=headers)
            if resp.status_code == 200:
                direct = self._extract_media_url(resp.text, embed_url)
                if direct:
                    return direct
        except httpx.HTTPError:
            pass  # fall through to the gate flow / embed fallback

        # 2) Announcement-gate flow for .../inc/embed/index.php embeds.
        if "embed/index.php" not in parsed.path:
            return None

        pid = (parse_qs(parsed.query).get("pid") or [""])[0]
        nonce = secrets.token_hex(16)
        try:
            await self._client.post(
                f"https://{parsed.hostname}/ad-verify",
                json={"nonce": nonce, "status": "clear", "id": pid},
                headers={"Referer": embed_url},
            )
            player_url = (
                f"https://{parsed.hostname}/inc/embed/video-js-old.php"
                f"?{parsed.query}&n={nonce}"
            )
            resp2 = await self._client.get(
                player_url, headers={"Referer": embed_url}
            )
        except httpx.HTTPError:
            return None

        if resp2.status_code != 200:
            return None
        return self._extract_media_url(resp2.text, player_url)

    def _resolve_relative_url(self, url: str) -> str:
        """Resolve a possibly-relative URL against the WCOStream base."""
        resolved = urljoin(self.base_url.rstrip("/") + "/", url)
        return resolved if self._safe_external_url(resolved) else ""

    async def extract_stream_url(
        self,
        anime_id: str,
        episode: int,
        quality: str = "1080p",
        slug: Optional[str] = None,
        anilist_client: Optional[Any] = None,
    ) -> "StreamResult":
        """Construct the episode page URL and extract the stream URL.

        ``anime_id`` is normally the AniList numeric ID.  If ``slug`` is not
        supplied and ``anime_id`` is numeric, the title is looked up via the
        injected ``anilist_client`` (if provided) and slugified.  When ``anime_id``
        is already a slug it is used directly.

        Returns a ``StreamResult`` distinguishing a real scraped embed link
        from a guessed fallback URL (which has no guarantee of pointing to
        working content) so callers can surface that distinction rather than
        reporting a guess as a verified success.
        """
        if episode < 1:
            raise ValueError("episode must be greater than zero")
        if quality not in self.FALLBACK_HOSTS:
            raise ValueError("unsupported quality")

        # Candidate titles all come from the SAME AniList entry (English
        # first, then romaji): WCOStream slugs usually follow the English
        # title ("naruto-shippuden", "attack-on-titan"), while AniList's
        # primary title is romaji ("Naruto: Shippuuden" slugifies to a
        # 404). Trying variants of the same entry can never silently
        # switch to a different season/title, and the verified-embed gate
        # below still applies to every candidate.
        candidate_titles: List[str] = []
        is_movie = False

        if slug:
            candidate_titles = [slug]
        elif anime_id.isdigit() and anilist_client is not None:
            variants = None
            fetch_variants = getattr(anilist_client, "fetch_title_variants", None)
            if callable(fetch_variants):
                variants = await fetch_variants(anime_id)
            if variants:
                candidate_titles = list(variants.get("titles") or [])
                is_movie = bool(variants.get("is_movie"))
            if not candidate_titles:
                title = await anilist_client.fetch_title(anime_id)
                if title:
                    candidate_titles = [title]
        else:
            # Assume anime_id is already a slug (e.g. "one-piece")
            candidate_titles = [anime_id]

        candidate_slugs: List[str] = []
        for title in candidate_titles:
            s = self.slugify(title)
            if s and s not in candidate_slugs:
                candidate_slugs.append(s)

        if not candidate_slugs:
            logger.warning("Could not resolve slug for anime_id %s", anime_id)
            return StreamResult(url="", verified=False, verification_level="not_found")

        logger.info(
            "Trying WCO candidates for anime_id %s ep %s: %s (movie=%s)",
            anime_id, episode, candidate_slugs, is_movie,
        )

        candidate_urls = [
            self.build_episode_url(s, episode) for s in candidate_slugs
        ]
        if is_movie:
            # Movie pages have no episode segment. Gated on the AniList
            # format of this exact entry, so a TV series can never fall
            # through to a same-named movie page.
            candidate_urls += [
                f"{self.base_url}/{s}-english-dubbed/" for s in candidate_slugs
            ]

        for candidate_url in candidate_urls:
            embed_url = await self.extract_wco_embed_link(candidate_url)
            if embed_url:
                # Prefer the direct media URL resolved from the embed
                # page; fall back to the embed URL itself when the host
                # refuses (bot wall / announcement gate).
                direct = await self._resolve_direct_media(embed_url)
                if direct and direct != embed_url:
                    logger.info("Resolved direct media via player page: %s", direct)
                    return StreamResult(
                        url=direct,
                        verified=True,
                        verification_level="direct_media",
                    )
                return StreamResult(
                    url=embed_url,
                    verified=True,
                    verification_level="embed_discovered",
                )

        # Fallback to a guessed embed URL pattern — this host/path combination
        # has not been confirmed to serve real content for this anime/episode,
        # so callers must not treat it the same as a verified scrape.
        fallback = (
            f"{self.FALLBACK_HOSTS.get(quality, self.FALLBACK_HOSTS['1080p'])}"
            f"/{anime_id}/{episode}/{quality}"
        )
        logger.warning("Falling back to unverified guessed stream URL: %s", fallback)
        return StreamResult(
            url=fallback,
            verified=False,
            verification_level="unverified_guess",
        )
