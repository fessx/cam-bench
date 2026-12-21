/**
 * Local in-browser VideoExtractor:
 * Loads a local video file (never uploaded anywhere), lets the user mark 2..4 axis points,
 * steps through the video at ~8-10 Hz using MediaPipe FaceLandmarker (with gap interpolation
 * and smoothing), and builds a playable ChallengeTrack.
 */
export class VideoExtractor {
  constructor({ getFaceLandmarker }) {
    this.getFaceLandmarker = getFaceLandmarker;
    this.aborted = false;
  }

  abort() {
    this.aborted = true;
  }

  async extract(videoEl, calPoints, { sampleRateHz = 8, maxDurationSec = 180, name = "Видео-челлендж", onProgress = () => {} } = {}) {
    this.aborted = false;
    const faceLandmarker = await this.getFaceLandmarker();
    if (!faceLandmarker) throw new Error("FaceLandmarker не загружен");

    const w = videoEl.videoWidth;
    const h = videoEl.videoHeight;
    if (!w || !h) throw new Error("Видео не готово");

    const durationSec = Math.min(videoEl.duration || 30, maxDurationSec);
    const totalSteps = Math.max(2, Math.floor(durationSec * sampleRateHz));

    const off = document.createElement("canvas");
    off.width = Math.min(480, w);
    off.height = Math.round((off.width / w) * h);
    const octx = off.getContext("2d", { alpha: false });

    const poly = buildPoly(calPoints, off.width, off.height);
    if (!poly) throw new Error("Задайте минимум 2 точки оси");

    const rawSamples = new Array(totalSteps).fill(null);
    let tsCounter = Math.round(performance.now()) + 10000;

    videoEl.pause();
    for (let i = 0; i < totalSteps; i++) {
      if (this.aborted) throw new Error("Анализ отменён");
      const targetTime = i / sampleRateHz;
      await seekTo(videoEl, targetTime);
      octx.drawImage(videoEl, 0, 0, off.width, off.height);
      tsCounter += Math.round(1000 / sampleRateHz);

      const res = faceLandmarker.detectForVideo(off, tsCounter);
      if (res.faceLandmarks && res.faceLandmarks.length > 0) {
        const lms = res.faceLandmarks[0];
        const mouth = {
          x: ((lms[13].x + lms[14].x) / 2) * off.width,
          y: ((lms[13].y + lms[14].y) / 2) * off.height,
        };
        rawSamples[i] = projectDepth(mouth, poly);
      }

      if (i % 4 === 0 || i === totalSteps - 1) {
        onProgress(Math.round(((i + 1) / totalSteps) * 100), i + 1, totalSteps);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    // Interpolate missing gaps and smooth with 3-tap moving average
    const filled = interpolateGaps(rawSamples);
    const smoothed = filled.map((_, i) => {
      const a = filled[Math.max(0, i - 1)];
      const b = filled[i];
      const c = filled[Math.min(filled.length - 1, i + 1)];
      return Math.round(Math.max(0, Math.min(100, (a + 2 * b + c) / 4)));
    });

    const detectedCount = rawSamples.filter((v) => v !== null).length;
    return {
      id: `vid_${Date.now()}`,
      name,
      durationSec: Number(durationSec.toFixed(1)),
      sampleRateHz,
      depths: smoothed,
      detectedPct: Math.round((detectedCount / totalSteps) * 100),
    };
  }
}

function seekTo(video, timeSec) {
  return new Promise((resolve) => {
    const onSeeked = () => {
      video.removeEventListener("seeked", onSeeked);
      resolve();
    };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.currentTime = Math.min(Math.max(0, timeSec), Math.max(0, (video.duration || timeSec) - 0.02));
  });
}

function buildPoly(calPoints, w, h) {
  if (!calPoints || calPoints.length < 2) return null;
  const pts = calPoints.map((p) => ({ x: p.x * w, y: p.y * h }));
  const segLens = [];
  const cumLens = [0];
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLens.push(len);
    totalLen += len;
    cumLens.push(totalLen);
  }
  return totalLen >= 10 ? { pts, segLens, cumLens, totalLen } : null;
}

function projectDepth(pt, poly) {
  let bestDist = Infinity;
  let bestArc = 0;
  for (let i = 0; i < poly.pts.length - 1; i++) {
    const a = poly.pts[i], b = poly.pts[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = poly.segLens[i];
    if (len < 1) continue;
    const u = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / (len * len)));
    const dist = Math.hypot(pt.x - (a.x + u * dx), pt.y - (a.y + u * dy));
    if (dist < bestDist) {
      bestDist = dist;
      bestArc = poly.cumLens[i] + u * len;
    }
  }
  return (bestArc / poly.totalLen) * 100;
}

function interpolateGaps(arr) {
  const out = [...arr];
  let lastValid = -1;
  for (let i = 0; i < out.length; i++) {
    if (out[i] !== null) {
      if (lastValid === -1) {
        for (let k = 0; k < i; k++) out[k] = out[i];
      } else if (i - lastValid > 1) {
        const a = out[lastValid], b = out[i];
        const span = i - lastValid;
        for (let k = 1; k < span; k++) out[lastValid + k] = a + ((b - a) * k) / span;
      }
      lastValid = i;
    }
  }
  if (lastValid === -1) return out.map(() => 0);
  for (let k = lastValid + 1; k < out.length; k++) out[k] = out[lastValid];
  return out;
}
