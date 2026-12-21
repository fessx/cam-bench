/**
 * MockDepthProvider: allows testing every game mode, wave, audio cue, and penalty
 * immediately without waiting for hardware or setting up a camera.
 */
export class MockDepthProvider {
  constructor() {
    this.depthPct = 0;
    this.autoFollow = false;
    this.autoTargetFn = null;
    this.mockCheat = false;
  }

  setDepth(pct) {
    this.depthPct = Math.max(0, Math.min(100, Number(pct) || 0));
  }

  setAutoFollow(enabled, targetFn = null) {
    this.autoFollow = enabled;
    this.autoTargetFn = targetFn;
  }

  triggerMockCheat(active) {
    this.mockCheat = !!active;
  }

  read(nowMs) {
    if (this.autoFollow && this.autoTargetFn) {
      const target = this.autoTargetFn();
      if (typeof target === "number") {
        // Follow target with slight human-like lag + tiny jitter
        const jitter = Math.sin(nowMs / 180) * 2.5;
        this.depthPct += (target + jitter - this.depthPct) * 0.22;
      }
    }
    const d = Math.max(0, Math.min(100, this.depthPct));
    return {
      depthPct: d,
      forceGrams: d > 20 ? Math.round(120 + d * 4) : 0,
      mockCheat: this.mockCheat,
    };
  }
}
