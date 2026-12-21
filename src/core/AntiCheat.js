/**
 * Real-time AntiCheat + Random Frame Audit Sampler.
 * Evaluates sensor/camera telemetry and captures random snapshots during deep strokes
 * for post-session verification (in-browser strict pass or external local model).
 */
export class AntiCheat {
  constructor(opts = {}) {
    this.maxFaceScale = opts.maxFaceScale ?? 1.35;
    this.maxOvershootPct = opts.maxOvershootPct ?? 125;
    this.corridorPct = opts.corridorPct ?? 35;
    this.minContactGrams = opts.minContactGrams ?? 40;
    this.auditTargetCount = opts.auditFramesPerSession ?? 4;

    this.mouthOpenLatch = false;
    this.auditSnapshots = [];
    this.lastAuditTs = 0;
    this.cheatStreakMs = 0;
    this.confirmedCheats = 0;
    this.cheatCooldownUntil = 0;
  }

  reset(auditTargetCount = 4) {
    this.mouthOpenLatch = false;
    this.auditSnapshots = [];
    this.lastAuditTs = 0;
    this.cheatStreakMs = 0;
    this.confirmedCheats = 0;
    this.cheatCooldownUntil = 0;
    this.auditTargetCount = auditTargetCount;
  }

  /**
   * @param {object} frame - Unified DepthFrame from SensorFusion
   * @param {number} dtMs
   * @param {number} nowMs
   * @param {Function|null} captureSnapshotFn - Optional callback () => dataUrl
   */
  evaluate(frame, dtMs, nowMs, captureSnapshotFn = null) {
    const reasons = [];

    // Mock source is always trusted for testing unless explicitly flagged
    if (frame.source === "mock") {
      return { isValid: !frame.mockCheat, reasons: frame.mockCheat ? ["MOCK_CHEAT"] : [], triggeredCheat: false };
    }

    // 1. Hardware base contact check (HX711 load cell)
    if (frame.hasBase && frame.depthPct >= 35 && frame.forceGrams !== null && frame.forceGrams < this.minContactGrams) {
      reasons.push("NO_CONTACT");
    }

    // 2. Camera anti-cheat checks (when camera telemetry is present)
    if (frame.cam) {
      const c = frame.cam;
      if (c.handInZone) reasons.push("HAND");
      if (c.faceFound) {
        if (c.unclampedPct > this.maxOvershootPct) reasons.push("OVERSHOOT");
        if (c.faceScale > 0 && c.faceScale > this.maxFaceScale) reasons.push("PERSPECTIVE");
        if (!frame.hasBase && c.offAxisPct > this.corridorPct) reasons.push("OFF_AXIS");

        if (frame.depthPct < 20) {
          this.mouthOpenLatch = false;
        } else if (c.openRatio >= 0.03 || c.jawOpen >= 0.06) {
          this.mouthOpenLatch = true;
        }

        if (frame.depthPct >= 30) {
          const mouthOk = frame.depthPct < 75
            ? (c.openRatio >= 0.025 || c.jawOpen >= 0.05)
            : (c.openRatio >= 0.018 && this.mouthOpenLatch);
          if (!mouthOk) reasons.push("CLOSED_MOUTH");
        }
      }
    }

    const isValid = reasons.length === 0;
    let triggeredCheat = false;

    // Require 450ms sustained cheat to avoid 1-frame noise strikes
    if (!isValid && frame.depthPct >= 25) {
      this.cheatStreakMs += dtMs;
      if (this.cheatStreakMs >= 450 && nowMs >= this.cheatCooldownUntil) {
        triggeredCheat = true;
        this.confirmedCheats++;
        this.cheatStreakMs = 0;
        this.cheatCooldownUntil = nowMs + 3000;
      }
    } else {
      this.cheatStreakMs = Math.max(0, this.cheatStreakMs - dtMs * 2);
    }

    // Random frame audit sampling during active deep strokes (or on confirmed cheat)
    if (captureSnapshotFn && this.auditSnapshots.length < this.auditTargetCount) {
      const spacingOk = nowMs - this.lastAuditTs > 5000;
      const shouldSample = triggeredCheat || (spacingOk && frame.depthPct >= 55 && Math.random() < 0.04);
      if (shouldSample) {
        const dataUrl = captureSnapshotFn();
        if (dataUrl) {
          this.lastAuditTs = nowMs;
          this.auditSnapshots.push({
            ts: nowMs,
            depthPct: Math.round(frame.depthPct),
            forceGrams: frame.forceGrams,
            reasons: [...reasons],
            dataUrl,
            auditStatus: "pending",
          });
        }
      }
    }

    return { isValid, reasons, triggeredCheat };
  }
}
