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

let pendingInit: Promise<void> | null = null;

/**
 * Ensure the AudioContext is resumed (required after autoplay policy blocks).
 * Call once at application startup or on first user interaction.
 */
export async function ensureAudioContext(): Promise<void> {
  if (pendingInit) return pendingInit;
  pendingInit = (async () => {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // Keep the context alive so it can be reused; do NOT close it.
  })();
  return pendingInit;
}

/**
 * Get or create the shared audio graph for a media element.
 * The graph owns the MediaElementAudioSourceNode for the lifetime of the
 * element. Audio Boost gain and analysis consumers attach to it without
 * ever recreating the source node.
 */
export function getAudioGraph(video: HTMLVideoElement): AudioGraph {
  const existing = graphs.get(video);
  if (existing) return existing;

  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) {
    throw new Error('Web Audio API not available');
  }

  const ctx = new Ctx();
  audioContexts.add(ctx);
  // Resume the context so audio can flow. Browsers start contexts in
  // "suspended" state until the user interacts with the page.
  if (ctx.state === 'suspended') {
    // Note: this may return a promise that rejects if not triggered by
    // a user gesture. We catch and log but continue — the context will
    // resume on the next user interaction.
    void ctx.resume().catch(() => {
      /* context will resume on next user gesture */
    });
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
  //           source → analysisGain → analyser → destination (analysis tap)
  source.connect(gain);
  gain.connect(ctx.destination);

  source.connect(analysisGain);
  analysisGain.connect(analyser);
  analyser.connect(ctx.destination);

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
      graphs.delete(video);
    },
  };

  graphs.set(video, graph);
  return graph;
}

/**
 * Set the Audio Boost gain. Does not recreate the source node.
 */
export function setAudioBoost(graph: AudioGraph, enabled: boolean): void {
  graph.gain.gain.setValueAtTime(enabled ? 1.5 : 1.0, graph.ctx.currentTime);
}

/**
 * Get the analyser node for analysis consumers (e.g. skip detection).
 * Consumers should connect their own processing nodes to the analyser
 * or read from it directly. The graph owns the analyser lifetime.
 */
export function getAnalyser(graph: AudioGraph): AnalyserNode {
  return graph.analyser;
}

/**
 * Destroy the graph for a media element (call on unmount).
 */
export function destroyGraph(video: HTMLVideoElement): void {
  const graph = graphs.get(video);
  if (graph) {
    graph.destroy();
  }
}

/**
 * Resume any suspended audio contexts. Call this on user interaction
 * (click/tap) to unblock audio playback under browser autoplay policies.
 */
export async function resumeAudio(): Promise<void> {
  await ensureAudioContext();
  // Also resume any existing contexts that may still be suspended.
  for (const ctx of audioContexts) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        /* will resume on next gesture */
      });
    }
  }
}
