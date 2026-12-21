/**
 * Local in-browser VideoExtractor v2:
 * Supports TWO seamless modes:
 *  1. Keyframe Axis Mode (1 or more keyframes placed at different timestamps in the video):
 *     - Smoothly interpolates the 0%->100% axis between keyframes (or snaps across scene cuts!).
 *     - Handles moving subjects, camera pans, and multi-angle edits.
 *  2. Auto-PCA Mode (0 keyframes placed):
 *     - Tracks mouth/head motion automatically, subtracts slow camera/body drift (moving baseline),
 *       finds dominant stroke axis via PCA, normalizes by faceH (zoom-invariant), and detects scene cuts.
 */
export class VideoExtractor {
  constructor({ getFaceLandmarker }) {
    this.getFaceLandmarker = getFaceLandmarker;
    this.aborted = false;
  }

  abort() {
    this.aborted = true;
  }

  /**
   * @param {HTMLVideoElement} videoEl
   * @param {Array<{t: number, pts: Array<{x:number,y:number}>}>} keyframes - Sorted or unsorted keyframes (may be empty for Auto-PCA)
   * @param {object} opts
   */
  async extract(videoEl, keyframes = [], {
    sampleRateHz = 6,
    startSec = 0,
    maxDurationSec = 60,
    interpMode = "smooth", // "smooth" | "step"
    name = "Видео-челлендж",
    onProgress = () => {},
  } = {}) {
    this.aborted = false;
    const faceLandmarker = await this.getFaceLandmarker();
    if (!faceLandmarker) throw new Error("FaceLandmarker не загружен");

    const w = videoEl.videoWidth;
    const h = videoEl.videoHeight;
    if (!w || !h) throw new Error("Видео не готово");

    const vidDur = videoEl.duration || 30;
    const clipStart = Math.max(0, Math.min(vidDur - 1, startSec || 0));
    const remaining = Math.max(1, vidDur - clipStart);
    const durationSec = maxDurationSec > 0 ? Math.min(remaining, maxDurationSec) : remaining;
    const totalSteps = Math.max(2, Math.floor(durationSec * sampleRateHz));

    const off = document.createElement("canvas");
    off.width = Math.min(480, w);
    off.height = Math.round((off.width / w) * h);
    const octx = off.getContext("2d", { alpha: false, willReadFrequently: true });

    // Tiny 16x16 canvas for fast scene-cut detection
    const cutCanvas = document.createElement("canvas");
    cutCanvas.width = 16;
    cutCanvas.height = 16;
    const cctx = cutCanvas.getContext("2d", { willReadFrequently: true });

    const validKfs = (keyframes || [])
      .filter((kf) => kf && Array.isArray(kf.pts) && kf.pts.length >= 2)
      .sort((a, b) => a.t - b.t);
    const useKeyframes = validKfs.length > 0;

    const samples = new Array(totalSteps).fill(null); // { x, y, faceH, depth, cut }
    let prevLuma = null;
    let tsCounter = Math.round(performance.now()) + 10000;

    videoEl.pause();
    for (let i = 0; i < totalSteps; i++) {
      if (this.aborted) throw new Error("Анализ отменён");
      const targetTime = clipStart + i / sampleRateHz;
      await seekTo(videoEl, targetTime);
      octx.drawImage(videoEl, 0, 0, off.width, off.height);

      // Scene-cut check via 16x16 luma MAD
      cctx.drawImage(off, 0, 0, 16, 16);
      const rgba = cctx.getImageData(0, 0, 16, 16).data;
      const luma = new Uint8Array(256);
      let diffSum = 0;
      for (let p = 0; p < 256; p++) {
        luma[p] = (rgba[p * 4] * 77 + rgba[p * 4 + 1] * 150 + rgba[p * 4 + 2] * 29) >> 8;
        if (prevLuma) diffSum += Math.abs(luma[p] - prevLuma[p]);
      }
      const isCut = prevLuma !== null && (diffSum / 256) > 36;
      prevLuma = luma;

      tsCounter += Math.round(1000 / sampleRateHz);
      const res = faceLandmarker.detectForVideo(off, tsCounter);
      if (res.faceLandmarks && res.faceLandmarks.length > 0) {
        const lms = res.faceLandmarks[0];
        const mx = ((lms[13].x + lms[14].x) / 2) * off.width;
        const my = ((lms[13].y + lms[14].y) / 2) * off.height;
        const fx = lms[10].x * off.width, fy = lms[10].y * off.height;
        const cx = lms[152].x * off.width, cy = lms[152].y * off.height;
        const faceH = Math.max(10, Math.hypot(fx - cx, fy - cy));

        let depth = null;
        if (useKeyframes) {
          const axisPts = sampleKeyframeAxis(validKfs, targetTime, interpMode);
          const poly = buildPoly(axisPts, off.width, off.height);
          if (poly) depth = projectDepth({ x: mx, y: my }, poly);
        }
        samples[i] = { x: mx, y: my, faceH, depth, cut: isCut };
      } else if (isCut) {
        samples[i] = { x: null, y: null, faceH: null, depth: null, cut: true };
      }

      if (i % 4 === 0 || i === totalSteps - 1) {
        onProgress(Math.round(((i + 1) / totalSteps) * 100), i + 1, totalSteps);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    let rawDepths;
    if (useKeyframes) {
      rawDepths = samples.map((s) => (s && s.depth !== null ? s.depth : null));
    } else {
      rawDepths = computeAutoPcaDepths(samples, sampleRateHz);
    }

    const filled = interpolateGaps(rawDepths);
    const smoothed = filled.map((_, i) => {
      const a = filled[Math.max(0, i - 1)];
      const b = filled[i];
      const c = filled[Math.min(filled.length - 1, i + 1)];
      return Math.round(Math.max(0, Math.min(100, (a + 2 * b + c) / 4)));
    });

    const detectedCount = samples.filter((s) => s && s.x !== null).length;
    return {
      id: `vid_${Date.now()}`,
      name,
      startSec: Number(clipStart.toFixed(1)),
      durationSec: Number(durationSec.toFixed(1)),
      sampleRateHz,
      depths: smoothed,
      detectedPct: Math.round((detectedCount / totalSteps) * 100),
      modeUsed: useKeyframes ? `keyframes(${validKfs.length})` : "auto_pca",
    };
  }
}

/**
 * Resample any 2..5 point polyline into exactly `k` evenly spaced points by arc length.
 */
function resamplePolyline(pts, k = 5) {
  if (!pts || pts.length < 2) return pts || [];
  const cum = [0];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    cum.push(total);
  }
  if (total < 1e-5) return Array.from({ length: k }, () => ({ ...pts[0] }));
  const out = [];
  for (let j = 0; j < k; j++) {
    const target = (j / (k - 1)) * total;
    let seg = 0;
    while (seg < pts.length - 2 && cum[seg + 1] < target) seg++;
    const segLen = Math.max(1e-5, cum[seg + 1] - cum[seg]);
    const u = Math.max(0, Math.min(1, (target - cum[seg]) / segLen));
    out.push({
      x: pts[seg].x + u * (pts[seg + 1].x - pts[seg].x),
      y: pts[seg].y + u * (pts[seg + 1].y - pts[seg].y),
    });
  }
  return out;
}

/**
 * Sample curved 2..5 point axis at timestamp `tSec` from sorted keyframes.
 * In "smooth" mode, resamples both surrounding polylines to 5 points and morphs smoothly!
 */
export function sampleKeyframeAxis(sortedKfs, tSec, interpMode = "smooth") {
  if (!sortedKfs || sortedKfs.length === 0) return null;
  if (sortedKfs.length === 1 || tSec <= sortedKfs[0].t) return sortedKfs[0].pts;
  const last = sortedKfs[sortedKfs.length - 1];
  if (tSec >= last.t) return last.pts;

  let idx = 0;
  for (let i = 0; i < sortedKfs.length - 1; i++) {
    if (tSec >= sortedKfs[i].t && tSec <= sortedKfs[i + 1].t) {
      idx = i;
      break;
    }
  }
  const a = sortedKfs[idx];
  const b = sortedKfs[idx + 1];
  if (interpMode === "step") return a.pts;

  const span = Math.max(0.001, b.t - a.t);
  const u = (tSec - a.t) / span;
  const ra = resamplePolyline(a.pts, 4);
  const rb = resamplePolyline(b.pts, 4);
  return ra.map((pa, i) => ({
    x: pa.x + u * (rb[i].x - pa.x),
    y: pa.y + u * (rb[i].y - pa.y),
  }));
}

/**
 * Auto-PCA mode (0 points):
 * Splits timeline into continuous segments at scene cuts, subtracts slow moving average (drift),
 * finds principal motion axis via 2D covariance eigenvector (oriented downward by default),
 * and normalizes depth 0..100% robustly using 5th..95th percentiles.
 */
function computeAutoPcaDepths(samples, hz) {
  const n = samples.length;
  const out = new Array(n).fill(null);

  // Split into segments at scene cuts
  const segments = [];
  let segStart = 0;
  for (let i = 0; i < n; i++) {
    if (samples[i] && samples[i].cut && i > segStart) {
      segments.push([segStart, i]);
      segStart = i;
    }
  }
  segments.push([segStart, n]);

  const winRadius = Math.max(8, Math.round(hz * 2.5)); // ~5s moving drift window

  for (const [s0, s1] of segments) {
    const valid = [];
    for (let i = s0; i < s1; i++) {
      if (samples[i] && samples[i].x !== null) valid.push(i);
    }
    if (valid.length < 4) continue;

    // 1. Subtract slow drift (moving average) and normalize by faceH
    const dxArr = [], dyArr = [];
    for (const idx of valid) {
      let sx = 0, sy = 0, cnt = 0;
      for (let j = Math.max(s0, idx - winRadius); j < Math.min(s1, idx + winRadius + 1); j++) {
        if (samples[j] && samples[j].x !== null) {
          sx += samples[j].x;
          sy += samples[j].y;
          cnt++;
        }
      }
      const fh = samples[idx].faceH || 50;
      dxArr.push((samples[idx].x - sx / cnt) / fh);
      dyArr.push((samples[idx].y - sy / cnt) / fh);
    }

    // 2. 2D PCA principal axis of (dx, dy)
    let cxx = 0, cxy = 0, cyy = 0;
    for (let k = 0; k < valid.length; k++) {
      cxx += dxArr[k] * dxArr[k];
      cxy += dxArr[k] * dyArr[k];
      cyy += dyArr[k] * dyArr[k];
    }
    const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    let ux = Math.cos(angle), uy = Math.sin(angle);
    // Default convention: moving downward (+Y) = deeper (+100%)
    if (uy < 0) { ux = -ux; uy = -uy; }

    // 3. Project onto principal axis and normalize 5th..95th percentile to 5..98%
    const proj = valid.map((_, k) => dxArr[k] * ux + dyArr[k] * uy);
    const sorted = [...proj].sort((a, b) => a - b);
    const pLo = sorted[Math.floor(sorted.length * 0.05)];
    const pHi = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    const span = Math.max(0.08, pHi - pLo);

    for (let k = 0; k < valid.length; k++) {
      const norm = (proj[k] - pLo) / span;
      out[valid[k]] = Math.max(0, Math.min(100, norm * 95 + 3));
    }
  }
  return out;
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
  const segLens = [], cumLens = [0];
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
  let bestDist = Infinity, bestArc = 0;
  for (let i = 0; i < poly.pts.length - 1; i++) {
    const a = poly.pts[i], b = poly.pts[i + 1];
    const dx = b.x - a.x, dy = b.y - a.y, len = poly.segLens[i];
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
        const a = out[lastValid], b = out[i], span = i - lastValid;
        for (let k = 1; k < span; k++) out[lastValid + k] = a + ((b - a) * k) / span;
      }
      lastValid = i;
    }
  }
  if (lastValid === -1) return out.map(() => 0);
  for (let k = lastValid + 1; k < out.length; k++) out[k] = out[lastValid];
  return out;
}
