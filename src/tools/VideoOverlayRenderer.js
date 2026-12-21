/**
 * VideoOverlayRenderer v2:
 * Overlays on top of local video:
 *  - Bottom: scrolling depth sinusoid with 4 color-coded depth zone lines (Головка / Ствол / Горло / По яйца)
 *  - Right side: schematic vertical anatomical gauge with 4 labeled zones + sliding glowing depth ring
 *  - Top-left: active zone badge & depth %
 * Also exports the combined video via Canvas + MediaRecorder (100% local).
 */
const ZONES = [
  { pct: 0, label: "Головка", color: "#38bdf8" },
  { pct: 33, label: "Ствол", color: "#facc15" },
  { pct: 66, label: "Горло", color: "#fb923c" },
  { pct: 100, label: "По яйца", color: "#22c55e" },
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

    // 1. Video frame
    ctx.drawImage(videoEl, 0, 0, w, h);

    // 2. Calibration 4-zone points (when marking axis)
    if (calPoints && calPoints.length > 0 && !track) {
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
          const z = ZONES[Math.min(3, p.idx)] || ZONES[0];
          ctx.fillStyle = z.color;
          ctx.beginPath();
          ctx.arc(x, y, 7.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#090b10";
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.font = "bold 12px system-ui, sans-serif";
          ctx.fillStyle = "#090b10";
          ctx.fillText(z.label, x + 12, y + 5);
          ctx.fillStyle = z.color;
          ctx.fillText(z.label, x + 11, y + 4);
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

    // 3. BOTTOM PANEL: Scrolling sinusoid with 4 zone lines
    const bandH = Math.max(84, Math.round(h * 0.25));
    const bandY = h - bandH;
    const sideW = Math.max(88, Math.round(w * 0.17));
    const waveW = w - sideW;

    ctx.fillStyle = "rgba(9, 11, 16, 0.78)";
    ctx.fillRect(0, bandY, w, bandH);

    const yOf = (d) => bandY + 12 + (Math.max(0, Math.min(100, d)) / 100) * (bandH - 22);

    // 4 horizontal zone lines on sinusoid
    ctx.font = "bold 9px system-ui, sans-serif";
    for (const z of ZONES) {
      const y = yOf(z.pct);
      ctx.strokeStyle = z.color + "55";
      ctx.lineWidth = 1;
      ctx.setLineDash(z.pct === 0 || z.pct === 100 ? [] : [4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(waveW, y);
      ctx.stroke();
      ctx.fillStyle = z.color;
      ctx.fillText(z.label, 5, Math.min(h - 4, y + 3));
    }
    ctx.setLineDash([]);

    // Scrolling rhythm wave (-2s past to +3.5s future)
    const nowX = waveW * 0.34;
    const pastSec = 2.0, futureSec = 3.5;
    const pxPerSec = (waveW - nowX) / futureSec;
    const xOf = (s) => nowX + (s - tLocal) * pxPerSec;

    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    const steps = 85;
    let prevPt = null;
    for (let i = 0; i <= steps; i++) {
      const s = (tLocal - pastSec) + (i / steps) * (pastSec + futureSec);
      if (s < 0 || s > track.durationSec) { prevPt = null; continue; }
      const d = sampleAt(s);
      const x = xOf(s), y = yOf(d);
      if (prevPt) {
        ctx.strokeStyle = zoneForDepth(d).color;
        ctx.beginPath();
        ctx.moveTo(prevPt.x, prevPt.y);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      prevPt = { x, y };
    }

    // Playhead & glowing dot
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(nowX, bandY + 4); ctx.lineTo(nowX, h - 4); ctx.stroke();

    ctx.fillStyle = curZone.color;
    ctx.beginPath(); ctx.arc(nowX, yOf(curDepth), 7.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; ctx.stroke();

    // 4. RIGHT SIDE PANEL: Schematic vertical silhouette gauge + 4 zones + sliding ring
    const panelX = w - sideW;
    ctx.fillStyle = "rgba(9, 11, 16, 0.72)";
    ctx.fillRect(panelX, 0, sideW, h);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(panelX, 0); ctx.lineTo(panelX, h); ctx.stroke();

    const gTop = 26;
    const gBot = h - 44;
    const gH = Math.max(80, gBot - gTop);
    const cx = panelX + sideW * 0.32;
    const shaftW = Math.max(16, Math.min(24, sideW * 0.24));
    const headR = shaftW * 0.62;
    const baseR = shaftW * 0.56;

    // Draw clean schematic silhouette (head + shaft + twin base circles)
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1.5;

    // Shaft body
    ctx.beginPath();
    ctx.roundRect(cx - shaftW / 2, gTop + headR * 0.6, shaftW, gH - headR * 0.6 - baseR * 0.5, shaftW * 0.45);
    ctx.fill();
    ctx.stroke();

    // Rounded tip (Головка)
    ctx.beginPath();
    ctx.arc(cx, gTop + headR, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Twin base circles (По яйца)
    ctx.beginPath();
    ctx.arc(cx - baseR * 0.72, gBot - baseR * 0.3, baseR * 0.75, 0, Math.PI * 2);
    ctx.arc(cx + baseR * 0.72, gBot - baseR * 0.3, baseR * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Filled depth progress from top (0%) down to curDepth%
    const depthY = gTop + (Math.max(0, Math.min(100, curDepth)) / 100) * (gH - baseR * 0.4);
    ctx.fillStyle = curZone.color + "88";
    ctx.beginPath();
    ctx.roundRect(cx - shaftW / 2 + 1, gTop + 2, shaftW - 2, Math.max(4, depthY - gTop), shaftW * 0.4);
    ctx.fill();

    // 4 zone tick marks & labels next to schematic
    ctx.font = "bold 9px system-ui, sans-serif";
    for (const z of ZONES) {
      const zy = gTop + (z.pct / 100) * (gH - baseR * 0.4);
      const isCur = curZone.label === z.label;
      ctx.strokeStyle = z.color;
      ctx.lineWidth = isCur ? 2.5 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + shaftW * 0.65, zy);
      ctx.lineTo(cx + shaftW * 0.95, zy);
      ctx.stroke();
      ctx.fillStyle = isCur ? z.color : "rgba(226, 232, 240, 0.7)";
      ctx.fillText(z.label, cx + shaftW * 1.05, zy + 3);
    }

    // Sliding depth ring indicator across the shaft
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - shaftW * 0.9, depthY);
    ctx.lineTo(cx + shaftW * 0.9, depthY);
    ctx.stroke();
    ctx.fillStyle = curZone.color;
    ctx.beginPath();
    ctx.arc(cx, depthY, 5, 0, Math.PI * 2);
    ctx.fill();

    // Big % readout at bottom of side panel
    ctx.fillStyle = curZone.color;
    ctx.font = "900 18px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`${Math.round(curDepth)}%`, panelX + sideW / 2, h - 14);
    ctx.restore();

    // 5. Top-left pill
    ctx.save();
    ctx.fillStyle = "rgba(9, 11, 16, 0.82)";
    ctx.beginPath();
    ctx.roundRect(10, 10, Math.min(waveW - 20, 210), 28, 14);
    ctx.fill();
    ctx.fillStyle = curZone.color;
    ctx.font = "bold 13px system-ui, sans-serif";
    ctx.fillText(`● ${curZone.label} · ${Math.round(curDepth)}%`, 20, 29);
    if (modeLabel) {
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      ctx.font = "600 10px system-ui, sans-serif";
      ctx.fillText(modeLabel, 10, bandY - 6);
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
