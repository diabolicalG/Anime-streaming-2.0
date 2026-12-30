// Shared audio graph per media element.
// Owns the single MediaElementAudioSourceNode so that Audio Boost and
// skip detection can coexist without creating duplicate source nodes.
// A media element must not be associated with multiple source nodes
// simultaneously; closing an AudioContext does not make another source
// node safe to create for that element.

type AudioGraph = {
  ctx: AudioContext;
  gain: GainNode;
  analyser: AnalyserNode;
  source: MediaElementAudioSourceNode;
  // Analysis consumers (e.g. skip detection) connect here to read audio data.
  analysisGain: GainNode;
  destroy: () => void;
};

// One graph per media element, keyed by the element itself.
const graphs = new WeakMap<HTMLVideoElement, AudioGraph>();

// Track all created AudioContexts so we can resume them on user interaction.
const audioContexts = new Set<AudioContext>();

// Track mount generation per element for StrictMode safety. In StrictMode,
// cleanup runs then re-mount runs synchronously. We use a deferred destroy
// (setTimeout 0) so the re-mount can cancel it by incrementing the generation.
const mountGeneration = new WeakMap<HTMLVideoElement, number>();

/**
 * Get or create the shared audio graph for a media element.
 * The graph owns the MediaElementAudioSourceNode for the lifetime of the
 * element. Audio Boost gain and analysis consumers attach to it without
 * ever recreating the source node.
 *
 * Returns null if Web Audio is unavailable or if the AudioContext cannot
 * be resumed (browser autoplay policy requires a user gesture before audio
 * can play). The caller is responsible for retrying on user interaction.
 */
export function getAudioGraph(video: HTMLVideoElement): AudioGraph | null {
  const existing = graphs.get(video);
  if (existing) return existing;

  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) {
    return null;
  }

  const ctx = new Ctx();
  audioContexts.add(ctx);

  // Resume the context so audio can flow. Browsers start contexts in
  // "suspended" state until the user interacts with the page.
  if (ctx.state === 'suspended') {
    // Attempt to resume now; if this fails because we are not handling a
    // user gesture, the context will remain suspended and we cannot route
    // audio through it. The caller should fall back to native playback.
    ctx.resume().catch(() => {
      /* context will resume on next user gesture */
    });
  }

  // If we could not resume the context, do not route audio through it.
  if (ctx.state !== 'running') {
    try {
      ctx.close();
    } catch {
      /* ignore */
    }
    audioContexts.delete(ctx);
    return null;
  }

  const gain = ctx.createGain();
  gain.gain.value = 1.0;

  // Analysis branch: consumers (skip detection) connect here to read data
  // without affecting the main output gain.
  const analysisGain = ctx.createGain();
  analysisGain.gain.value = 1.0;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;

  // Create the source node ONCE. It is never recreated for the life of this graph.
  const source = ctx.createMediaElementSource(video);

  // Wiring: source → gain → destination (main output)
  //           source → analyser (analysis only; NOT connected to destination)
  // Only ONE path to the speakers: through gain → destination.
  source.connect(gain);
  gain.connect(ctx.destination);

  source.connect(analysisGain);
  analysisGain.connect(analyser);
  // NOTE: analyser is NOT connected to ctx.destination. Connecting it would
  // send audio to the speakers a second time, doubling volume / phase issues.
  // The analyser is a passive tap that only reads FFT/time-domain data.

  const graph: AudioGraph = {
    ctx,
    gain,
    analyser,
    source,
    analysisGain,
    destroy: () => {
      try {
        source.disconnect();
      } catch {
        /* ignore */
      }
      try {
        gain.disconnect();
      } catch {
        /* ignore */
      }
      try {
        analysisGain.disconnect();
      } catch {
        /* ignore */
      }
      try {
        analyser.disconnect();
      } catch {
        /* ignore */
      }
      try {
        ctx.close();
      } catch {
        /* ignore */
      }
      audioContexts.delete(ctx);
      graphs.delete(video);
    },
  };

  graphs.set(video, graph);
  return graph;
}

/**
 * Destroy the graph for a media element (call on unmount).
 * Uses deferred destruction (setTimeout 0) for StrictMode safety: the cleanup
 * in StrictMode is immediately followed by a re-mount, which increments the
 * mount generation. The deferred destroy checks the generation and cancels
 * itself if the element has been re-mounted.
 */
export function destroyGraph(video: HTMLVideoElement): void {
  const gen = mountGeneration.get(video) ?? 0;
  // Schedule deferred destroy. If a re-mount happens, the new mount
  // increments the generation, and this destroy becomes a no-op.
  setTimeout(() => {
    const currentGen = mountGeneration.get(video) ?? 0;
    if (currentGen !== gen) {
      // Re-mounted (StrictMode) — do not destroy.
      return;
    }
    const graph = graphs.get(video);
    if (graph) {
      graph.destroy();
    }
  }, 0);
}

/**
 * Increment the mount generation for a video element. Call on mount.
 */
export function incrementMountGeneration(video: HTMLVideoElement): number {
  const gen = (mountGeneration.get(video) ?? 0) + 1;
  mountGeneration.set(video, gen);
  return gen;
}

/**
 * Set the Audio Boost gain. Does not recreate the source node.
 */
export function setAudioBoost(graph: AudioGraph, enabled: boolean): void {
  graph.gain.gain.setValueAtTime(enabled ? 1.5 : 1.0, graph.ctx.currentTime);
}

/**
 * Resume any suspended audio contexts. Call this on user interaction
 * (click/tap) to unblock audio playback under browser autoplay policies.
 */
export async function resumeAudio(): Promise<void> {
  for (const ctx of audioContexts) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        /* will resume on next gesture */
      });
    }
  }
}