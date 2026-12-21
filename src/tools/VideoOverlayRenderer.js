/**
 * VideoOverlayRenderer:
 * Draws a local video onto a canvas with a live rhythm-wave & depth-bar HUD overlaid on top,
 * and can record/export the combined video directly in the browser via Canvas + MediaRecorder
 * (zero server upload, 100% private).
 */
export class VideoOverlayRenderer {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
    this.recording = false;
    this.mediaRecorder = null;
    this.chunks = [];
  }

  /**
   * Draw one frame of `videoEl` with the extracted `track` rhythm wave & depth gauge overlaid.
   */
  drawFrame(videoEl, track, calPoints = [], modeLabel = "") {
    if (!videoEl || !videoEl.videoWidth) return;
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const targetW = Math.min(540, vw);
    const targetH = Math.round((targetW / vw) * vh);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    // 1. Base video frame
    ctx.drawImage(videoEl, 0, 0, w, h);

    // 2. Calibration axis points (supports sparse 4-slot array or dense polyline)
    if (calPoints && calPoints.length > 0 && !track) {
      const slotLabels = ["Головка", "Ствол", "Горло", "По яйца"];
      const slotColors = ["#38bdf8", "#facc15", "#fb923c", "#22c55e"];
      const placed = calPoints.map((p, i) => (p ? { ...p, idx: i } : null)).filter(Boolean);
      if (placed.length > 0) {
        ctx.save();
        if (placed.length >= 2) {
          ctx.strokeStyle = "#38bdf8";
          ctx.lineWidth = 3;
          ctx.beginPath();
          placed.forEach((p, k) => {
            const x = p.x * w, y = p.y * h;
            if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          });
          ctx.stroke();
        }
        placed.forEach((p) => {
          const x = p.x * w, y = p.y * h;
          const col = slotColors[p.idx] || "#fff";
          const lbl = calPoints.length === 4 ? (slotLabels[p.idx] || `${p.idx + 1}`) : (p.idx === 0 ? "0%" : (p.idx === calPoints.length - 1 ? "100%" : `${p.idx + 1}`));
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(x, y, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#090b10";
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.font = "bold 12px system-ui, sans-serif";
          ctx.fillStyle = "#090b10";
          ctx.fillText(lbl, x + 11, y + 5);
          ctx.fillStyle = col;
          ctx.fillText(lbl, x + 10, y + 4);
        });
        ctx.restore();
      }
      return;
    }

    if (!track || !track.depths || track.depths.length < 2) return;

    const tSec = videoEl.currentTime || 0;
    const hz = track.sampleRateHz || 10;
    const sampleAt = (sec) => {
      const f = Math.max(0, Math.min(track.depths.length - 1, sec * hz));
      const lo = Math.floor(f), hi = Math.min(track.depths.length - 1, lo + 1);
      return track.depths[lo] + (f - lo) * (track.depths[hi] - track.depths[lo]);
    };

    const curDepth = sampleAt(tSec);
    const nextDepth = sampleAt(tSec + 0.25);
    const delta = nextDepth - curDepth;
    const isHold = curDepth >= 82 && Math.abs(delta) < 6;
    const cue = isHold ? "● ДЕРЖИ!" : (curDepth < 20 ? "▲ ВДОХ" : (delta > 4 ? "▼ ВНИЗ" : (delta < -4 ? "▲ ВВЕРХ" : "↕ В ТАКТ")));

    // 3. Semi-transparent bottom wave band (22% of video height)
    const bandH = Math.max(76, Math.round(h * 0.24));
    const bandY = h - bandH;
    ctx.fillStyle = "rgba(9, 11, 16, 0.72)";
    ctx.fillRect(0, bandY, w, bandH);

    // Horizontal 50% and 90% guide lines
    const yOf = (d) => bandY + 12 + (Math.max(0, Math.min(100, d)) / 100) * (bandH - 22);
    ctx.strokeStyle = "rgba(34, 197, 94, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, yOf(90)); ctx.lineTo(w, yOf(90)); ctx.stroke();

    // Scrolling rhythm wave (-2s past to +3.5s future)
    const nowX = w * 0.32;
    const pastSec = 2.0, futureSec = 3.5;
    const pxPerSec = (w - nowX) / futureSec;
    const xOf = (s) => nowX + (s - tSec) * pxPerSec;

    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    const steps = 80;
    for (let i = 0; i <= steps; i++) {
      const s = (tSec - pastSec) + (i / steps) * (pastSec + futureSec);
      if (s < 0 || s > track.durationSec) continue;
      const x = xOf(s), y = yOf(sampleAt(s));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Playhead & glowing cursor
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(nowX, bandY + 4); ctx.lineTo(nowX, h - 4); ctx.stroke();

    ctx.fillStyle = isHold ? "#22c55e" : (curDepth >= 70 ? "#f59e0b" : "#38bdf8");
    ctx.beginPath(); ctx.arc(nowX, yOf(curDepth), 7, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();

    // 4. Right vertical depth gauge bar
    const barW = 14, barX = w - barW - 10, barTop = 44, barH = bandY - barTop - 12;
    if (barH > 40) {
      ctx.fillStyle = "rgba(9, 11, 16, 0.65)";
      ctx.fillRect(barX, barTop, barW, barH);
      const fillH = (curDepth / 100) * barH;
      ctx.fillStyle = curDepth >= 85 ? "#22c55e" : (curDepth >= 50 ? "#f59e0b" : "#38bdf8");
      ctx.fillRect(barX, barTop, barW, fillH);
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.strokeRect(barX, barTop, barW, barH);
    }

    // 5. Top pill with big cue & depth %
    ctx.fillStyle = "rgba(9, 11, 16, 0.78)";
    ctx.beginPath();
    ctx.roundRect(10, 10, Math.min(w - 20, 230), 28, 14);
    ctx.fill();
    ctx.fillStyle = isHold ? "#22c55e" : "#f1f5f9";
    ctx.font = "bold 14px system-ui, sans-serif";
    ctx.fillText(`${cue}  ·  ${Math.round(curDepth)}%`, 22, 29);

    if (modeLabel) {
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.fillText(modeLabel, 12, bandY + 14);
    }
  }

  /**
   * Plays video from start to end while drawing overlay and recording to downloadable .mp4/.webm.
   */
  async exportOverlayVideo(videoEl, track, { onProgress = () => {} } = {}) {
    if (typeof MediaRecorder === "undefined" || !this.canvas.captureStream) {
      throw new Error("Браузер не поддерживает запись видео с canvas (MediaRecorder)");
    }

    const mimeCandidates = [
      "video/mp4;codecs=avc1",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
    const ext = mimeType.includes("mp4") ? "mp4" : "webm";

    this.chunks = [];
    const stream = this.canvas.captureStream(30);
    this.mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 2_500_000 } : undefined);
    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    const donePromise = new Promise((resolve) => {
      this.mediaRecorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: mimeType || "video/webm" });
        resolve({ blob, ext });
      };
    });

    this.recording = true;
    videoEl.pause();
    videoEl.currentTime = 0;
    await new Promise((r) => { videoEl.onseeked = () => r(); });

    this.mediaRecorder.start(250);
    await videoEl.play();

    const duration = Math.min(videoEl.duration || track.durationSec, track.durationSec);
    await new Promise((resolve) => {
      const step = () => {
        if (!this.recording || videoEl.ended || videoEl.currentTime >= duration - 0.05) {
          videoEl.pause();
          this.recording = false;
          if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
            this.mediaRecorder.stop();
          }
          resolve();
          return;
        }
        this.drawFrame(videoEl, track, [], track.name);
        onProgress(Math.min(100, Math.round((videoEl.currentTime / Math.max(1, duration)) * 100)));
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    const { blob, ext: fileExt } = await donePromise;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(track.name || "rhythm_video").replace(/\s+/g, "_")}_overlay.${fileExt}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return fileExt;
  }

  stopExport() {
    this.recording = false;
  }
}
