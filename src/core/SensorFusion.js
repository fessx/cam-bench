/**
 * SensorFusion: produces a unified DepthFrame from whichever providers are active.
 * Priority:
 *  - Hybrid / BLE: ESP32-S3 Base (VL53L8CX + HX711) owns depth/tempo/hold; Camera provides AntiCheat + audit frames.
 *  - Camera-lite: Camera owns depth + AntiCheat.
 *  - Mock: Touch/slider/auto-bot simulator for testing without hardware.
 */
export class SensorFusion {
  constructor({ mockProvider, bleBaseProvider, cameraProvider }) {
    this.mock = mockProvider;
    this.ble = bleBaseProvider;
    this.cam = cameraProvider;
    this.mode = "mock"; // "mock" | "camera" | "hybrid" | "ble"
    this.toyLengthMm = 160;
    this.prevDepth = 0;
    this.lastTs = performance.now();
  }

  setMode(mode) {
    this.mode = mode;
  }

  setToyLengthMm(mm) {
    this.toyLengthMm = Math.max(50, Math.min(400, Number(mm) || 160));
  }

  getFrame(nowMs) {
    const dt = Math.max(1, Math.min(120, nowMs - this.lastTs));
    this.lastTs = nowMs;

    if (this.mode === "mock") {
      const m = this.mock.read(nowMs);
      const depthPct = m.depthPct;
      const vel = ((depthPct - this.prevDepth) / dt) * 1000;
      this.prevDepth = depthPct;
      return {
        ts: nowMs,
        dt,
        source: "mock",
        hasBase: false,
        depthPct,
        depthMm: Math.round((depthPct / 100) * this.toyLengthMm),
        velPctPerSec: vel,
        forceGrams: m.forceGrams,
        cam: null,
        mockCheat: m.mockCheat,
        connected: true,
      };
    }

    const bleState = this.ble.read(nowMs);
    const camState = this.cam.read(nowMs);
    const hasFreshBle = bleState.connected && (nowMs - bleState.lastPacketTs < 1500);

    if ((this.mode === "ble" || this.mode === "hybrid") && hasFreshBle) {
      const depthPct = bleState.depthPct;
      const vel = ((depthPct - this.prevDepth) / dt) * 1000;
      this.prevDepth = depthPct;
      return {
        ts: nowMs,
        dt,
        source: this.mode === "hybrid" && camState.active ? "hybrid" : "ble",
        hasBase: true,
        depthPct,
        depthMm: bleState.depthMm ?? Math.round((depthPct / 100) * this.toyLengthMm),
        velPctPerSec: vel,
        forceGrams: bleState.forceGrams,
        cam: this.mode === "hybrid" && camState.active ? camState : null,
        connected: true,
      };
    }

    // Fallback to Camera-lite
    const depthPct = camState.active && camState.faceFound ? camState.depthPct : 0;
    const vel = camState.active && camState.faceFound ? ((depthPct - this.prevDepth) / dt) * 1000 : 0;
    this.prevDepth = depthPct;
    return {
      ts: nowMs,
      dt,
      source: "camera",
      hasBase: false,
      depthPct,
      depthMm: Math.round((depthPct / 100) * this.toyLengthMm),
      velPctPerSec: vel,
      forceGrams: null,
      cam: camState.active ? camState : null,
      connected: camState.active,
    };
  }
}
