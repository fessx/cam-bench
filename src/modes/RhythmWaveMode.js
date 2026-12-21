/**
 * Mode 1: Rhythm Wave — smooth sinusoidal target depth with configurable BPM & difficulty.
 */
export class RhythmWaveMode {
  constructor(opts = {}) {
    this.id = "rhythm_wave";
    this.name = "Ритм-волна";
    this.bpm = opts.bpm ?? 36;
    this.minDepth = opts.minDepth ?? 15;
    this.maxDepth = opts.maxDepth ?? 92;
    this.durationSec = opts.durationSec ?? 120;
    this.tolerance = opts.tolerance ?? 18;
    this.rampBpm = opts.rampBpm ?? 10; // Gradual speed increase over session
  }

  reset() {}

  getTarget(tSec) {
    if (this.durationSec > 0 && tSec >= this.durationSec) {
      return { done: true, targetDepth: 0, tolerance: this.tolerance, phaseLabel: "Финиш", cue: "ГОТОВО!", cueType: "ok", isRest: true };
    }

    const progress = this.durationSec > 0 ? Math.min(1, tSec / this.durationSec) : 0;
    const curBpm = this.bpm + this.rampBpm * progress;
    const freqHz = curBpm / 60;
    // Integrated phase for smooth frequency ramp
    const phase = 2 * Math.PI * ((this.bpm / 60) * tSec + 0.5 * (this.rampBpm / 60 / Math.max(1, this.durationSec)) * tSec * tSec);
    const wave = (1 - Math.cos(phase)) / 2; // Starts at 0 (top), goes smoothly to 1 (bottom)
    const targetDepth = this.minDepth + wave * (this.maxDepth - this.minDepth);
    const deriv = Math.sin(phase);

    const goingDown = deriv > 0.15;
    const atBottom = wave > 0.85;
    const cue = atBottom ? "● ГЛУБЖЕ" : (goingDown ? "▼ ВНИЗ" : "▲ ВВЕРХ");
    const cueType = atBottom ? "hold" : "ok";

    return {
      done: false,
      targetDepth,
      tolerance: this.tolerance,
      phaseLabel: `${Math.round(curBpm)} BPM · ${Math.max(0, Math.ceil(this.durationSec - tSec))}с`,
      cue,
      cueType,
      isRest: false,
      beatPhase: (phase / (2 * Math.PI)) % 1,
      bpm: curBpm,
    };
  }
}
