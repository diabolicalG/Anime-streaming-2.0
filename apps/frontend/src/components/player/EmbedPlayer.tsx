import type { StreamSource } from '../../types/streaming';

/**
 * Plays third-party embed pages (e.g. Shivra/WCOStream fallback embeds) in
 * a sandboxed iframe. Deliberately separate from the HLS VideoPlayer: no
 * media element, no HLS, and no cookies/tokens are ever sent to the embed
 * origin (an iframe navigation carries no app credentials, and
 * `referrerPolicy="no-referrer"` leaks nothing about the app page).
 */
export function EmbedPlayer({ source }: { source: StreamSource }) {
  return (
    <div className="embed-player" data-testid="embed-player">
      <iframe
        title="Stream embed"
        src={source.url}
        sandbox="allow-scripts allow-same-origin allow-presentation"
        referrerPolicy="no-referrer"
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        allowFullScreen
        loading="lazy"
      />
    </div>
  );
}
