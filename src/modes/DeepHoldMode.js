/**
 * Mode 2: Deep Hold — progressive holds at the base (>= 88%) with breathing recovery pauses.
 */
export class DeepHoldMode {
  constructor(opts = {}) {
    this.id = "deep_hold";
    this.name = "Задержка у основания";
    this.holdSteps = opts.holdSteps ?? [3, 5, 7, 10, 12]; // seconds per round
    this.restSec = opts.restSec ?? 6;
    this.rampSec = 1.5;
    this.targetBaseDepth = opts.targetBaseDepth ?? 92;
    this.tolerance = opts.tolerance ?? 16;
  }

  reset() {}

  getTarget(tSec) {
    let cursor = 0;
    for (let i = 0; i < this.holdSteps.length; i++) {
      const holdDur = this.holdSteps[i];
      const roundNum = i + 1;

      // 1. Rest / Breathe phase
      const restDur = i === 0 ? 3 : this.restSec;
      if (tSec < cursor + restDur) {
        const left = Math.ceil(cursor + restDur - tSec);
        return {
          done: false,
          targetDepth: 10,
          tolerance: 25,
          phaseLabel: `Раунд ${roundNum}/${this.holdSteps.length} · Отдых ${left}с`,
          cue: `▲ ДЫШИ (${left})`,
          cueType: "ok",
          isRest: true,
          tts: left === 3 ? "Приготовься" : null,
        };
      }
      cursor += restDur;

      // 2. Descent ramp
      if (tSec < cursor + this.rampSec) {
        const f = (tSec - cursor) / this.rampSec;
        return {
          done: false,
          targetDepth: 10 + f * (this.targetBaseDepth - 10),
          tolerance: 22,
          phaseLabel: `Раунд ${roundNum}/${this.holdSteps.length} · Погружение`,
          cue: "▼ ДО ОСНОВАНИЯ",
          cueType: "warn",
          isRest: false,
          tts: "Вниз до основания",
        };
      }
      cursor += this.rampSec;

      // 3. Base Hold
      if (tSec < cursor + holdDur) {
        const left = Math.ceil(cursor + holdDur - tSec);
        return {
          done: false,
          targetDepth: this.targetBaseDepth,
          tolerance: this.tolerance,
          phaseLabel: `Раунд ${roundNum}/${this.holdSteps.length} · Удержание ${holdDur}с`,
          cue: `● ДЕРЖИ ${left}с`,
          cueType: "hold",
          isRest: false,
          tts: `Держи ${holdDur} секунд`,
        };
      }
      cursor += holdDur;

      // 4. Ascent ramp
      if (tSec < cursor + this.rampSec) {
        const f = (tSec - cursor) / this.rampSec;
        return {
          done: false,
          targetDepth: this.targetBaseDepth - f * (this.targetBaseDepth - 10),
          tolerance: 25,
          phaseLabel: `Раунд ${roundNum}/${this.holdSteps.length} · Подъём`,
          cue: "▲ ВВЕРХ",
          cueType: "ok",
          isRest: true,
          tts: "Отлично, вверх и дыши",
        };
      }
      cursor += this.rampSec;
    }

    return {
      done: true,
      targetDepth: 0,
      tolerance: 25,
      phaseLabel: "Все раунды пройдены",
      cue: "ГОТОВО!",
      cueType: "ok",
      isRest: true,
    };
  }
}
