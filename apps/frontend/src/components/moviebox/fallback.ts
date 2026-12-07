/**
 * Deliberate local fallback artwork for MovieBox cards/banners when the API
 * provides neither a poster nor a cover. Rendered as an inline SVG data URI so
 * no network request is made and no broken-image icon can appear.
 */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fallbackArtwork(label: string, accent = '#7c5cff'): string {
  const safe = escapeXml(label.slice(0, 42) || 'MovieBox');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${accent}" stop-opacity="0.35"/>
      <stop offset="1" stop-color="#0f1116" stop-opacity="0.9"/>
    </linearGradient>
  </defs>
  <rect width="400" height="600" fill="#0f1116"/>
  <rect width="400" height="600" fill="url(#g)"/>
  <g fill="none" stroke="${accent}" stroke-opacity="0.5" stroke-width="3">
    <rect x="150" y="250" width="100" height="70" rx="10"/>
    <path d="M190 265 L215 285 L190 305 Z" fill="${accent}" fill-opacity="0.6" stroke="none"/>
  </g>
  <text x="200" y="380" font-family="Inter, system-ui, sans-serif" font-size="20" font-weight="600" fill="#e7e9ee" text-anchor="middle">${safe}</text>
  <text x="200" y="410" font-family="Inter, system-ui, sans-serif" font-size="12" fill="#8b90a0" text-anchor="middle">No artwork available</text>
</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}