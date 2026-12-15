"""Scraper slug-candidate tests: same-entry variants only, movie gate.

Run: .venv/bin/python3 -m pytest tests/test_scraper_candidates.py
"""
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from scrapers.wco_scraper import WCOStreamScraper  # noqa: E402


class FakeAniList:
    def __init__(self, titles, is_movie):
        self._titles = titles
        self._is_movie = is_movie

    async def fetch_title_variants(self, anime_id):
        return {"titles": self._titles, "is_movie": self._is_movie}

    async def fetch_title(self, anime_id):
        return self._titles[0] if self._titles else None


class RecordingScraper(WCOStreamScraper):
    def __init__(self, embeds_by_url):
        super().__init__(base_url="https://www.wcostream.tv")
        self._embeds = embeds_by_url
        self.tried = []

    async def extract_wco_embed_link(self, episode_url):
        self.tried.append(episode_url)
        return self._embeds.get(episode_url)


def run(coro):
    return asyncio.run(coro)


def test_english_slug_tried_for_shippuden():
    # AniList romaji "Naruto: Shippuuden" slugifies to a 404 on WCO;
    # the English title of the SAME entry is the working slug.
    scraper = RecordingScraper(
        {
            "https://www.wcostream.tv/naruto-shippuden-episode-1-english-dubbed/": "https://embed.example/x",
        }
    )
    fake = FakeAniList(["Naruto: Shippuden", "Naruto: Shippuuden"], is_movie=False)
    result = run(scraper.extract_stream_url("1735", 1, anilist_client=fake))
    assert result.verified is True
    assert result.url == "https://embed.example/x"
    assert scraper.tried[0].endswith("naruto-shippuden-episode-1-english-dubbed/")


def test_english_slug_tried_for_attack_on_titan():
    scraper = RecordingScraper(
        {
            "https://www.wcostream.tv/attack-on-titan-episode-1-english-dubbed/": "https://embed.example/y",
        }
    )
    fake = FakeAniList(["Attack on Titan", "Shingeki no Kyojin"], is_movie=False)
    result = run(scraper.extract_stream_url("16498", 1, anilist_client=fake))
    assert result.verified is True
    assert scraper.tried[0].endswith("attack-on-titan-episode-1-english-dubbed/")


def test_movie_pattern_only_for_movie_format():
    scraper = RecordingScraper(
        {
            "https://www.wcostream.tv/your-name-english-dubbed/": "https://embed.example/m",
        }
    )
    fake = FakeAniList(["Your Name.", "Kimi no Na wa."], is_movie=True)
    result = run(scraper.extract_stream_url("21519", 1, anilist_client=fake))
    assert result.verified is True
    assert result.url == "https://embed.example/m"
    # Episode patterns were tried first, movie pattern last.
    assert scraper.tried[-1] == "https://www.wcostream.tv/your-name-english-dubbed/"


def test_movie_pattern_never_tried_for_tv():
    scraper = RecordingScraper({})
    fake = FakeAniList(["Naruto: Shippuden", "Naruto: Shippuuden"], is_movie=False)
    result = run(scraper.extract_stream_url("1735", 1, anilist_client=fake))
    assert result.verified is False
    assert all("-episode-" in u for u in scraper.tried)


def test_meta_embedurl_extracted_from_movie_page():
    """Movie pages carry <meta itemprop=embedURL> instead of an iframe."""
    html = (
        '<html><head><title>Your Name. English Dubbed</title>'
        '<meta itemprop="embedURL" content="/inc/cizgifilmlerizle/embed.php?file=animesw%2FYour%20Name.flv&hd=1" />'
        "</head><body></body></html>"
    )

    class FakeResponse:
        status_code = 200
        text = html

    class FakeClient:
        is_closed = False

        async def get(self, url):
            return FakeResponse()

    scraper = WCOStreamScraper(base_url="https://www.wcostream.tv")
    scraper._client = FakeClient()
    url = run(scraper.extract_wco_embed_link("https://www.wcostream.tv/your-name-english-dubbed"))
    assert url is not None
    assert url.startswith("https://www.wcostream.tv/inc/cizgifilmlerizle/embed.php?file=")
    assert "Your%20Name.flv" in url


def test_no_candidate_verified_returns_unverified():
    scraper = RecordingScraper({})
    fake = FakeAniList(["Attack on Titan", "Shingeki no Kyojin"], is_movie=False)
    result = run(scraper.extract_stream_url("16498", 1, anilist_client=fake))
    assert result.verified is False
    assert result.verification_level == "unverified_guess"


# --- AniList lookup regressions -------------------------------------------

def test_fetch_anime_falls_through_on_mal_404():
    """AniList hard-404s unknown MAL ids; auto mode must try the AniList id next."""
    import httpx
    from scrapers.anilist_client import AniListClient

    client = AniListClient()
    calls = []

    async def fake_graphql(query, variables):
        calls.append(variables)
        if "idMal" in variables:
            req = httpx.Request("POST", "https://graphql.anilist.co")
            resp = httpx.Response(404, request=req)
            raise httpx.HTTPStatusError("404", request=req, response=resp)
        return {
            "Media": {
                "id": 21519,
                "idMal": 32281,
                "title": {"romaji": "Kimi no Na wa.", "english": "Your Name.", "native": "君の名は。"},
                "format": "MOVIE",
            }
        }

    client._graphql = fake_graphql
    data = run(client.fetch_anime("21519"))
    assert data["data"]["title_english"] == "Your Name."
    assert data["data"]["type"] == "movie"
    assert len(calls) == 2


def test_fetch_title_variants_uses_anilist_id():
    from scrapers.anilist_client import AniListClient

    client = AniListClient()
    seen = {}

    async def fake_fetch_anime(anime_id, id_type="auto"):
        seen["id_type"] = id_type
        return {
            "data": {
                "title": "Kimi no Na wa.",
                "title_english": "Your Name.",
                "title_romaji": "Kimi no Na wa.",
                "title_japanese": "君の名は。",
                "type": "movie",
            }
        }

    client.fetch_anime = fake_fetch_anime
    variants = run(client.fetch_title_variants("21519"))
    assert seen["id_type"] == "anilist"
    assert variants["is_movie"] is True
    assert variants["titles"][0] == "Your Name."


# --- direct media resolution ----------------------------------------------

EMBED_URL = (
    "https://embed.wcostream.com/inc/embed/index.php"
    "?file=benim-yeni2%2F2%2FDeath%20Note%2FEP1.flv&fullhd=1&pid=47573&h=abc&t=1&embed=neptun"
)
EPISODE_URL = "https://www.wcostream.tv/death-note-episode-1-english-dubbed/"
ANNOUNCEMENT_HTML = "<html><head><title>Announcement</title></head><body>gate</body></html>"
PLAYER_HTML = (
    '<html><head><title>Player</title></head><body>'
    '<script>var player = {source: "https://cdn.example-cdn.net/hls/deathnote/playlist.m3u8?token=x"};</script>'
    "</body></html>"
)


class _Resp:
    def __init__(self, status_code, text=""):
        self.status_code = status_code
        self.text = text


class GateClient:
    is_closed = False

    def __init__(self, player_html):
        self._player_html = player_html
        self.posts = []

    async def get(self, url, headers=None):
        if "video-js-old" in url:
            return _Resp(200, self._player_html)
        return _Resp(200, ANNOUNCEMENT_HTML)

    async def post(self, url, json=None, headers=None):
        self.posts.append((url, json))
        return _Resp(204, "")


def test_resolve_direct_media_via_gate_flow():
    scraper = WCOStreamScraper(base_url="https://www.wcostream.tv")
    scraper._client = GateClient(PLAYER_HTML)
    direct = run(scraper._resolve_direct_media(EMBED_URL))
    assert direct == "https://cdn.example-cdn.net/hls/deathnote/playlist.m3u8?token=x"
    assert scraper._client.posts and scraper._client.posts[0][1]["status"] == "clear"


def test_extract_stream_url_prefers_direct_media():
    scraper = RecordingScraper({EPISODE_URL: EMBED_URL})
    scraper._client = GateClient(PLAYER_HTML)
    fake = FakeAniList(["Death Note"], is_movie=False)
    result = run(scraper.extract_stream_url("1535", 1, anilist_client=fake))
    assert result.verified is True
    assert result.verification_level == "direct_media"
    assert result.url.endswith(".m3u8?token=x")


def test_extract_stream_url_falls_back_to_embed_when_gate_blocks():
    scraper = RecordingScraper({EPISODE_URL: EMBED_URL})
    scraper._client = GateClient(ANNOUNCEMENT_HTML)
    fake = FakeAniList(["Death Note"], is_movie=False)
    result = run(scraper.extract_stream_url("1535", 1, anilist_client=fake))
    assert result.verified is True
    assert result.verification_level == "embed_discovered"
    assert result.url == EMBED_URL
