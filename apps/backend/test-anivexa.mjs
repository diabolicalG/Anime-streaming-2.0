import axios from 'axios';

const base = 'http://localhost:4000';
const client = axios.create({ baseURL: base, timeout: 90000 });

function preview(obj, maxLen = 400) {
  const s = JSON.stringify(obj);
  return s.length > maxLen ? s.slice(0, maxLen) + '…' : s;
}

console.log('═══════════════════════════════════════');
console.log('TEST 1: GET /episodes/21  (Attack on Titan — small)');
console.log('═══════════════════════════════════════');
try {
  const { data, status } = await client.get('/episodes/21');
  console.log('Status:', status);
  console.log('Top-level keys:', Object.keys(data));
  console.log('Preview:', preview(data, 800));

  let episodes = null;
  if (Array.isArray(data.episodes)) episodes = data.episodes;
  else if (Array.isArray(data?.data?.episodes)) episodes = data.data.episodes;
  else if (data?.providers && typeof data.providers === 'object') {
    for (const v of Object.values(data.providers)) {
      if (Array.isArray(v?.episodes)) { episodes = v.episodes; break; }
    }
  }

  if (episodes) {
    console.log('\n✅ Found episode array with', episodes.length, 'items');
    console.log('First episode:', preview(episodes[0], 400));
  } else {
    console.log('\n❌ Could not find episode array');
  }
} catch (err) {
  console.error('❌ FAILED:', err.response?.status, err.response?.data ?? err.message);
}

console.log('\n═══════════════════════════════════════');
console.log('TEST 2: GET /watch/anipm/21/sub/anipm-1');
console.log('═══════════════════════════════════════');
try {
  const { data, status } = await client.get('/watch/anipm/21/sub/anipm-1');
  console.log('Status:', status);
  console.log('Top-level keys:', Object.keys(data));
  console.log('Preview:', preview(data, 1500));

  let sources = null;
  if (Array.isArray(data.sources)) sources = data.sources;
  else if (Array.isArray(data?.data?.sources)) sources = data.data.sources;
  else if (Array.isArray(data.links)) sources = data.links;
  else if (Array.isArray(data.streams)) sources = data.streams;

  if (sources) {
    console.log('\n✅ Found sources array with', sources.length, 'items');
    console.log('First source:', preview(sources[0], 400));
  } else {
    console.log('\n⚠️  Could not find sources array — paste the preview above');
  }

  const subs = data.subtitles ?? data.data?.subtitles ?? [];
  if (Array.isArray(subs) && subs.length > 0) {
    console.log('Subtitles:', preview(subs, 400));
  }
} catch (err) {
  console.error('❌ FAILED:', err.response?.status, err.response?.data ?? err.message);
}
