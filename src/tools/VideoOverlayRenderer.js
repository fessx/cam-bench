/**
 * VideoOverlayRenderer v3 — Neon Floating Reference Style:
 *  - No heavy dark bottom/side boxes!
 *  - Crisp translucent horizontal zone lines floating directly over the video (Головка / Ствол / Горло / По яйца)
 *  - Thick smooth glowing neon wave (mint-green for light/tip/lick zone, neon pink for main/deep strokes)
 *  - Centered glowing white dot riding the wave right in the middle of the frame
 *  - Minimal translucent schematic vertical depth meter on the right edge (4 zones + sliding ring)
 */
const ZONES = [
  { pct: 0, label: "Головка", color: "#2ee6a6" },
  { pct: 33, label: "Ствол", color: "#ff66a3" },
  { pct: 66, label: "Горло", color: "#ff2e7a" },
  { pct: 100, label: "По яйца", color: "#e11d48" },
];

function zoneForDepth(d) {
  if (d >= 83) return ZONES[3];
  if (d >= 50) return ZONES[2];
  if (d >= 20) return ZONES[1];
  return ZONES[0];
}

export class VideoOverlayRenderer {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
    this.recording = false;
    this.mediaRecorder = null;
    this.chunks = [];
  }

  drawFrame(videoEl, track, calPoints = [], modeLabel = "") {
    if (!videoEl || !videoEl.videoWidth) return;
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const targetW = Math.min(640, vw);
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

    // 2. Calibration 4-zone points (when marking axis)
    if (calPoints && calPoints.length > 0 && !track) {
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
          const col = slotColors[Math.min(3, p.idx)] || "#fff";
          const lbl = ZONES[Math.min(3, p.idx)].label;
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(x, y, 7.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#090b10";
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.font = "bold 12px system-ui, sans-serif";
          ctx.fillStyle = "#090b10";
          ctx.fillText(lbl, x + 12, y + 5);
          ctx.fillStyle = col;
          ctx.fillText(lbl, x + 11, y + 4);
        });
        ctx.restore();
      }
      return;
    }

    if (!track || !track.depths || track.depths.length < 2) return;

    const startOffset = track.startSec || 0;
    const tLocal = Math.max(0, (videoEl.currentTime || 0) - startOffset);
    const hz = track.sampleRateHz || 6;
    const sampleAt = (sec) => {
      const f = Math.max(0, Math.min(track.depths.length - 1, sec * hz));
      const lo = Math.floor(f), hi = Math.min(track.depths.length - 1, lo + 1);
      return track.depths[lo] + (f - lo) * (track.depths[hi] - track.depths[lo]);
    };

    const curDepth = sampleAt(tLocal);
    const curZone = zoneForDepth(curDepth);

    // 3. FLOATING NEON WAVE DIRECTLY OVER VIDEO (no heavy black box!)
    // Spans vertical band from 36% to 84% of frame height, leaving right 13% for schematic gauge
    const sideW = Math.max(72, Math.round(w * 0.14));
    const waveW = w - sideW;
    const bandTop = Math.round(h * 0.38);
    const bandBot = Math.round(h * 0.86);
    const bandH = bandBot - bandTop;
    const yOf = (d) => bandTop + (Math.max(0, Math.min(100, d)) / 100) * bandH;

    // Subtle thin translucent horizontal guide lines (like reference!)
    ctx.save();
    ctx.font = "600 10px system-ui, sans-serif";
    for (const z of ZONES) {
      const y = yOf(z.pct);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.24)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(waveW, y);
      ctx.stroke();
      ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
      ctx.fillText(z.label, 8, y - 4);
    }

    // Smooth glowing neon curve (-2.2s past to +2.8s future, playhead near center at 46%!)
    const nowX = waveW * 0.46;
    const pastSec = 2.2, futureSec = 2.8;
    const pxPerSec = waveW / (pastSec + futureSec);
    const xOf = (s) => nowX + (s - tLocal) * pxPerSec;

    const pts = [];
    const steps = 90;
    for (let i = 0; i <= steps; i++) {
      const s = (tLocal - pastSec) + (i / steps) * (pastSec + futureSec);
      if (s < 0 || s > track.durationSec) continue;
      const d = sampleAt(s);
      pts.push({ x: xOf(s), y: yOf(d), d });
    }

    // Draw smooth glowing neon segments (mint-green for light/tip < 22%, neon pink for strokes >= 22%)
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const midD = (a.d + b.d) / 2;
      const col = midD < 22 ? "#2ee6a6" : "#ff2e7a";
      ctx.strokeStyle = col;
      ctx.shadowColor = col;
      ctx.shadowBlur = 14;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Crisp inner core highlight on the neon curve
    ctx.shadowBlur = 0;
    ctx.lineWidth = 2;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const midD = (a.d + b.d) / 2;
      ctx.strokeStyle = midD < 22 ? "rgba(210, 255, 240, 0.85)" : "rgba(255, 210, 228, 0.85)";
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Centered glowing white playhead dot riding the wave
    const dotY = yOf(curDepth);
    ctx.shadowColor = "#ffffff";
    ctx.shadowBlur = 12;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(nowX, dotY, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = curDepth < 22 ? "#2ee6a6" : "#ff2e7a";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();

    // 4. RIGHT EDGE: Translucent schematic silhouette gauge (no heavy dark block!)
    ctx.save();
    const cx = w - sideW * 0.56;
    const gTop = Math.round(h * 0.16);
    const gBot = Math.round(h * 0.84);
    const gH = Math.max(80, gBot - gTop);
    const shaftW = Math.max(14, Math.min(22, sideW * 0.28));
    const headR = shaftW * 0.62;
    const baseR = shaftW * 0.55;

    ctx.fillStyle = "rgba(15, 18, 28, 0.45)";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
    ctx.lineWidth = 1.5;

    // Shaft
    ctx.beginPath();
    ctx.roundRect(cx - shaftW / 2, gTop + headR * 0.6, shaftW, gH - headR * 0.6 - baseR * 0.5, shaftW * 0.45);
    ctx.fill();
    ctx.stroke();

    // Tip (Головка)
    ctx.beginPath();
    ctx.arc(cx, gTop + headR, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Base (По яйца)
    ctx.beginPath();
    ctx.arc(cx - baseR * 0.72, gBot - baseR * 0.3, baseR * 0.75, 0, Math.PI * 2);
    ctx.arc(cx + baseR * 0.72, gBot - baseR * 0.3, baseR * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glowing depth fill from top down to curDepth
    const depthY = gTop + (Math.max(0, Math.min(100, curDepth)) / 100) * (gH - baseR * 0.4);
    const fillCol = curDepth < 22 ? "#2ee6a6" : "#ff2e7a";
    ctx.fillStyle = fillCol + "aa";
    ctx.beginPath();
    ctx.roundRect(cx - shaftW / 2 + 1.5, gTop + 2, shaftW - 3, Math.max(4, depthY - gTop), shaftW * 0.4);
    ctx.fill();

    // Sliding white indicator bar
    ctx.strokeStyle = "#ffffff";
    ctx.shadowColor = fillCol;
    ctx.shadowBlur = 8;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - shaftW * 0.85, depthY);
    ctx.lineTo(cx + shaftW * 0.85, depthY);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // % badge under schematic
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 15px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`${Math.round(curDepth)}%`, cx, gBot + 22);
    ctx.restore();

    // 5. Minimal top-left active zone pill
    ctx.save();
    ctx.fillStyle = "rgba(10, 12, 18, 0.58)";
    ctx.beginPath();
    ctx.roundRect(10, 10, 170, 26, 13);
    ctx.fill();
    ctx.fillStyle = curZone.color;
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.fillText(`● ${curZone.label} · ${Math.round(curDepth)}%`, 20, 27);
    if (modeLabel) {
      ctx.fillStyle = "rgba(255,255,255,0.6)";
      ctx.font = "600 10px system-ui, sans-serif";
      ctx.fillText(modeLabel, 14, h - 10);
    }
    ctx.restore();
  }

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

    const startSec = track.startSec || 0;
    const endSec = Math.min(videoEl.duration || (startSec + track.durationSec), startSec + track.durationSec);

    this.recording = true;
    videoEl.pause();
    videoEl.currentTime = startSec;
    await new Promise((r) => { videoEl.onseeked = () => r(); });

    this.mediaRecorder.start(250);
    await videoEl.play();

    await new Promise((resolve) => {
      const step = () => {
        if (!this.recording || videoEl.ended || videoEl.currentTime >= endSec - 0.05) {
          videoEl.pause();
          this.recording = false;
          if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
            this.mediaRecorder.stop();
          }
          resolve();
          return;
        }
        this.drawFrame(videoEl, track, [], track.name);
        onProgress(Math.min(100, Math.round(((videoEl.currentTime - startSec) / Math.max(1, endSec - startSec)) * 100)));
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
