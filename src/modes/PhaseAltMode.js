/**
 * Mode 3: Phase Alternation — e.g. 3× mid-depth strokes (55%) -> 1× deep stroke (95%) + hold 3.5s.
 */
export class PhaseAltMode {
  constructor(opts = {}) {
    this.id = "phase_alt";
    this.name = "Чередование фаз";
    this.midCount = opts.midCount ?? 3;
    this.midDepth = opts.midDepth ?? 55;
    this.deepDepth = opts.deepDepth ?? 94;
    this.strokeSec = opts.strokeSec ?? 1.5;
    this.holdSec = opts.holdSec ?? 3.5;
    this.restSec = opts.restSec ?? 2.5;
    this.cycles = opts.cycles ?? 6;
    this.tolerance = opts.tolerance ?? 18;
  }

  reset() {}

  getTarget(tSec) {
    const midBlockSec = this.midCount * this.strokeSec;
    const deepInSec = 1.0;
    const deepOutSec = 1.0;
    const cycleSec = midBlockSec + deepInSec + this.holdSec + deepOutSec + this.restSec;
    const totalSec = this.cycles * cycleSec;

    if (tSec >= totalSec) {
      return { done: true, targetDepth: 0, tolerance: 25, phaseLabel: "Серия завершена", cue: "ГОТОВО!", cueType: "ok", isRest: true };
    }

    const cycleIdx = Math.floor(tSec / cycleSec) + 1;
    const localT = tSec % cycleSec;

    // 1. Mid-depth strokes
    if (localT < midBlockSec) {
      const strokeNum = Math.floor(localT / this.strokeSec) + 1;
      const frac = (localT % this.strokeSec) / this.strokeSec;
      const wave = (1 - Math.cos(2 * Math.PI * frac)) / 2;
      const targetDepth = 15 + wave * (this.midDepth - 15);
      return {
        done: false,
        targetDepth,
        tolerance: this.tolerance,
        phaseLabel: `Цикл ${cycleIdx}/${this.cycles} · Середина ${strokeNum}/${this.midCount}`,
        cue: `↕ СЕРЕДИНА ${strokeNum}/${this.midCount}`,
        cueType: "ok",
        isRest: false,
      };
    }

    // 2. Deep plunge
    let c = midBlockSec;
    if (localT < c + deepInSec) {
      const f = (localT - c) / deepInSec;
      return {
        done: false,
        targetDepth: 15 + f * (this.deepDepth - 15),
        tolerance: 22,
        phaseLabel: `Цикл ${cycleIdx}/${this.cycles} · Заглот!`,
        cue: "▼ ГЛУБОКО!",
        cueType: "warn",
        isRest: false,
        tts: "Глубоко до основания",
      };
    }
    c += deepInSec;

    // 3. Base hold
    if (localT < c + this.holdSec) {
      const left = Math.ceil(c + this.holdSec - localT);
      return {
        done: false,
        targetDepth: this.deepDepth,
        tolerance: this.tolerance,
        phaseLabel: `Цикл ${cycleIdx}/${this.cycles} · Удержание`,
        cue: `● ДЕРЖИ ${left}с`,
        cueType: "hold",
        isRest: false,
        tts: "Держи",
      };
    }
    c += this.holdSec;

    // 4. Exit + breathe
    if (localT < c + deepOutSec) {
      const f = (localT - c) / deepOutSec;
      return {
        done: false,
        targetDepth: this.deepDepth - f * (this.deepDepth - 15),
        tolerance: 25,
        phaseLabel: `Цикл ${cycleIdx}/${this.cycles} · Выход`,
        cue: "▲ ВВЕРХ",
        cueType: "ok",
        isRest: true,
      };
    }

    return {
      done: false,
      targetDepth: 15,
      tolerance: 25,
      phaseLabel: `Цикл ${cycleIdx}/${this.cycles} · Вдох`,
      cue: "▲ ВДОХ",
      cueType: "ok",
      isRest: true,
    };
  }
}
