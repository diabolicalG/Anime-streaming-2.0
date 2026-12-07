import { searchMovies, getMovieStream } from '../apps/backend/src/providers/moviebox/moviebox.service';

async function main(): Promise<void> {
  console.log('[moviebox-bridge-test] Searching for "Inception"...');
  const searchResult = await searchMovies('Inception');
  console.log('[moviebox-bridge-test] search result:', JSON.stringify(searchResult, null, 2));

  if (!searchResult.ok || searchResult.data.length === 0) {
    console.error('[moviebox-bridge-test] No search results');
    process.exit(1);
  }

  const first = searchResult.data[0];
  console.log(
    `[moviebox-bridge-test] First result: ${first.title} (id=${first.detailPath}, type=${first.type})`
  );

  console.log(
    `[moviebox-bridge-test] Getting stream for ${first.detailPath}...`
  );
  const streamResult = await getMovieStream(first.detailPath);
  console.log('[moviebox-bridge-test] stream result:', JSON.stringify(streamResult, null, 2));

  if (!streamResult.ok) {
    console.error('[moviebox-bridge-test] Stream failed:', streamResult.error);
    process.exit(1);
  }

  const proxiedUrl = streamResult.data.url;
  console.log(`\n[moviebox-bridge-test] Proxied URL: ${proxiedUrl}`);

  if (!proxiedUrl.startsWith('http://localhost:8001/sub-proxy?url=')) {
    console.error('[moviebox-bridge-test] URL does not start with expected proxy prefix');
    process.exit(1);
  }

  console.log('[moviebox-bridge-test] All tests passed!');
}

main().catch((err) => {
  console.error('[moviebox-bridge-test] Fatal error:', err);
  process.exit(1);
});
