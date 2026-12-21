/**
 * WaveCanvas: high-contrast scrolling rhythm-game canvas.
 * Left of "NOW" line (x = 34%): actual depth trace (colored by validity).
 * Right of "NOW" line (x = 34%..100%): upcoming 4.5s preview of target corridor + center curve.
 */
export class WaveCanvas {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
    this.trace = []; // { t, d, ok, cheat }
    this.pastSec = 2.5;
    this.futureSec = 4.5;
    this.resize();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(200, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(160, Math.floor(rect.height * dpr));
  }

  reset() {
    this.trace = [];
  }

  pushSample(tSec, depthPct, inZone, isCheat) {
    this.trace.push({ t: tSec, d: depthPct, ok: inZone, cheat: isCheat });
    const cutoff = tSec - this.pastSec - 0.5;
    while (this.trace.length > 0 && this.trace[0].t < cutoff) {
      this.trace.shift();
    }
  }

  render({ mode, nowSec, currentDepth, inZone, isCheat, active }) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const padTop = 54 * dpr;
    const padBot = 36 * dpr;
    const plotH = Math.max(40, h - padTop - padBot);

    const yOf = (depthPct) => padTop + (Math.max(0, Math.min(100, depthPct)) / 100) * plotH;
    const nowX = w * 0.34;
    const pxPerSec = (w - nowX) / this.futureSec;
    const xOf = (tSec) => nowX + (tSec - nowSec) * pxPerSec;

    ctx.clearRect(0, 0, w, h);

    // 1. Depth zone bands & labels (0% top -> 100% base at bottom!)
    ctx.fillStyle = "rgba(34, 197, 94, 0.08)";
    ctx.fillRect(0, yOf(85), w, yOf(100) - yOf(85));

    ctx.font = `bold ${10 * dpr}px system-ui, sans-serif`;
    for (const z of [0, 25, 50, 75, 90, 100]) {
      const y = yOf(z);
      ctx.strokeStyle = z >= 90 ? "rgba(34,197,94,0.45)" : (z === 50 ? "rgba(56,189,248,0.28)" : "rgba(148,163,184,0.16)");
      ctx.lineWidth = (z >= 90 ? 1.5 : 1) * dpr;
      ctx.setLineDash(z === 0 || z === 100 ? [] : [5 * dpr, 5 * dpr]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      ctx.fillStyle = z >= 90 ? "rgba(34,197,94,0.85)" : "rgba(148,163,184,0.65)";
      ctx.fillText(`${z}%`, 8 * dpr, y - 4 * dpr);
    }
    ctx.setLineDash([]);

    // 2. Target corridor + wave curve across visible window
    if (mode) {
      const tStart = Math.max(0, nowSec - this.pastSec);
      const tEnd = nowSec + this.futureSec;
      const steps = 90;
      const dt = (tEnd - tStart) / steps;
      const upperPts = [];
      const lowerPts = [];
      const midPts = [];

      for (let i = 0; i <= steps; i++) {
        const ts = tStart + i * dt;
        const tgt = mode.getTarget(ts);
        if (tgt.done) break;
        const x = xOf(ts);
        midPts.push({ x, y: yOf(tgt.targetDepth) });
        upperPts.push({ x, y: yOf(Math.max(0, tgt.targetDepth - tgt.tolerance)) });
        lowerPts.push({ x, y: yOf(Math.min(100, tgt.targetDepth + tgt.tolerance)) });
      }

      if (midPts.length >= 2) {
        // Corridor fill
        ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
        ctx.beginPath();
        ctx.moveTo(upperPts[0].x, upperPts[0].y);
        for (let i = 1; i < upperPts.length; i++) ctx.lineTo(upperPts[i].x, upperPts[i].y);
        for (let i = lowerPts.length - 1; i >= 0; i--) ctx.lineTo(lowerPts[i].x, lowerPts[i].y);
        ctx.closePath();
        ctx.fill();

        // Target center wave
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2.5 * dpr;
        ctx.beginPath();
        ctx.moveTo(midPts[0].x, midPts[0].y);
        for (let i = 1; i < midPts.length; i++) ctx.lineTo(midPts[i].x, midPts[i].y);
        ctx.stroke();
      }
    }

    // 3. "NOW" vertical playhead line
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(nowX, padTop - 8 * dpr);
    ctx.lineTo(nowX, h - padBot + 8 * dpr);
    ctx.stroke();

    // 4. Actual user trace (past)
    if (this.trace.length >= 2) {
      ctx.lineWidth = 3 * dpr;
      ctx.lineCap = "round";
      for (let i = 1; i < this.trace.length; i++) {
        const a = this.trace[i - 1], b = this.trace[i];
        ctx.strokeStyle = b.cheat ? "#ef4444" : (b.ok ? "#22c55e" : "#f59e0b");
        ctx.beginPath();
        ctx.moveTo(xOf(a.t), yOf(a.d));
        ctx.lineTo(xOf(b.t), yOf(b.d));
        ctx.stroke();
      }
    }

    // 5. Current depth glowing cursor at NOW line
    const cy = yOf(currentDepth);
    const col = !active ? "#94a3b8" : (isCheat ? "#ef4444" : (inZone ? "#22c55e" : "#f59e0b"));
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(nowX, cy, 10 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.5 * dpr;
    ctx.stroke();
  }
}
