// Smart Auto-Skip: client-side audio fingerprinting to detect intro/outro
// even when the provider doesn't supply skip timestamps.

const DB_NAME = 'kuro-skip-times';
const STORE_NAME = 'skip_times';

interface SkipFingerprint {
  windows: number[]; // spectral centroid per 5s window
  energy: number[];  // RMS energy per 5s window
}

interface DetectedSkipTimes {
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  confidence: number;
  detectedAt: number;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getStoredSkipTimes(animeId: number, episode: number): Promise<DetectedSkipTimes | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(`skip_${animeId}_${episode}`);
    return new Promise((resolve) => {
      req.onsuccess = () => resolve(req.result?.value ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function storeSkipTimes(animeId: number, episode: number, times: DetectedSkipTimes): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put({ key: `skip_${animeId}_${episode}`, value: times });
  } catch {
    // Silently fail — IndexedDB may not be available
  }
}

export async function detectSkipTimes(
  video: HTMLVideoElement,
  animeId: number,
  episode: number,
  knownIntro?: { start: number; end: number }
): Promise<DetectedSkipTimes | null> {
  // Check cache first
  const cached = await getStoredSkipTimes(animeId, episode);
  if (cached && Date.now() - cached.detectedAt < 30 * 24 * 60 * 60 * 1000) {
    return cached;
  }

  // If provider already gave us intro times, use them
  if (knownIntro) {
    const times: DetectedSkipTimes = {
      intro: knownIntro,
      confidence: 1.0,
      detectedAt: Date.now(),
    };
    await storeSkipTimes(animeId, episode, times);
    return times;
  }

  // Audio fingerprinting
  try {
    const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    let source: MediaElementAudioSourceNode | null = null;
    try {
      source = audioCtx.createMediaElementSource(video);
    } catch {
      // Another MediaElementAudioSourceNode is already connected to this
      // media element (e.g. from the player's audio boost). Cannot create a
      // second one — skip audio fingerprinting gracefully.
      audioCtx.close();
      return null;
    }
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    analyser.connect(audioCtx.destination);

    const windowSize = 5; // seconds per window
    const totalWindows = Math.min(24, Math.floor(120 / windowSize)); // analyze first 120s
    const fingerprints: SkipFingerprint = { windows: [], energy: [] };

    // Seek to start and analyze
    const originalTime = video.currentTime;
    video.currentTime = 0;
    await new Promise((r) => setTimeout(r, 100));

    for (let i = 0; i < totalWindows; i++) {
      const targetTime = i * windowSize;
      video.currentTime = targetTime;
      await new Promise((r) => setTimeout(r, 200));

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const timeData = new Uint8Array(analyser.fftSize);
      analyser.getByteFrequencyData(freqData);
      analyser.getByteTimeDomainData(timeData);

      // Spectral centroid
      let weightedSum = 0;
      let magnitudeSum = 0;
      for (let j = 0; j < freqData.length; j++) {
        weightedSum += j * freqData[j];
        magnitudeSum += freqData[j];
      }
      const centroid = magnitudeSum > 0 ? weightedSum / magnitudeSum : 0;

      // RMS energy
      let rmsSum = 0;
      for (let j = 0; j < timeData.length; j++) {
        const val = (timeData[j] - 128) / 128;
        rmsSum += val * val;
      }
      const rms = Math.sqrt(rmsSum / timeData.length);

      fingerprints.windows.push(Math.round(centroid));
      fingerprints.energy.push(Math.round(rms * 1000));
    }

    // Restore original position
    video.currentTime = originalTime;

    // Detect intro: look for a repeating pattern in the first 30s (6 windows)
    // Intro music typically spans 30-90s and has consistent spectral features
    const introEnd = detectIntroEnd(fingerprints, totalWindows);

    if (introEnd > 5) {
      const times: DetectedSkipTimes = {
        intro: { start: 0, end: introEnd },
        confidence: 0.75,
        detectedAt: Date.now(),
      };
      await storeSkipTimes(animeId, episode, times);
      audioCtx.close();
      return times;
    }

    audioCtx.close();
    return null;
  } catch {
    return null;
  }
}

function detectIntroEnd(fp: SkipFingerprint, totalWindows: number): number {
  // Look for a transition point where spectral features change significantly
  // Intro → content transition is usually a noticeable shift in centroid/energy
  const centroids = fp.windows;
  const energies = fp.energy;

  // Calculate average of first 3 windows (likely intro)
  const introAvgCentroid = (centroids[0] + centroids[1] + centroids[2]) / 3;
  const introAvgEnergy = (energies[0] + energies[1] + energies[2]) / 3;

  // Find where features diverge from intro pattern
  for (let i = 3; i < totalWindows; i++) {
    const centroidDiff = Math.abs(centroids[i] - introAvgCentroid) / (introAvgCentroid || 1);
    const energyDiff = Math.abs(energies[i] - introAvgEnergy) / (introAvgEnergy || 1);

    // If both centroid and energy change significantly, this is likely the transition
    if (centroidDiff > 0.3 && energyDiff > 0.3) {
      return i * 5; // intro ends at this window
    }
  }

  // No clear transition found — check if the whole thing is similar (no intro)
  const allSimilar = centroids.every((c, i) =>
    i === 0 || Math.abs(c - centroids[0]) / (centroids[0] || 1) < 0.2
  );
  if (allSimilar) return 0; // No distinct intro

  return 90; // Default: assume 90s intro
}

export { getStoredSkipTimes, storeSkipTimes };
export default detectSkipTimes;
