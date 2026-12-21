/**
 * Mode 5: Calibration / Tester Mode ("Тестер / Отладка")
 * The player acts as a QA tester executing 7 distinct calibration drills in sequence.
 * Each drill advances ONLY when the player actually completes the required reps, hold, or rhythm time.
 */
export class CalibrationTesterMode {
  constructor(opts = {}) {
    this.id = "calibration_tester";
    this.name = "Тестер / Калибровка";
    this.tolerance = opts.tolerance ?? 18;
    this.stages = [
      { type: "reps", title: "Тест 1/7 · Разминка 50%", targetReps: 5, minDepth: 50, resetDepth: 22, bpm: 34, tts: "Тест один. Пять проходов до середины." },
      { type: "reps", title: "Тест 2/7 · Глубина 75%", targetReps: 4, minDepth: 75, resetDepth: 25, bpm: 30, tts: "Тест два. Четыре глубоких прохода до семидесяти пяти процентов." },
      { type: "rhythm", title: "Тест 3/7 · Стабильный ритм", targetSec: 12, bpm: 44, minD: 20, maxD: 85, tts: "Тест три. Держи ритм двенадцать секунд." },
      { type: "hold", title: "Тест 4/7 · Датчик базы (4с)", targetHoldSec: 4.0, minDepth: 88, restSec: 3, tts: "Тест четыре. Проверка базы. Удержи четыре секунды." },
      { type: "reps", title: "Тест 5/7 · Импульс (быстро)", targetReps: 6, minDepth: 65, resetDepth: 25, bpm: 64, tts: "Тест пять. Шесть быстрых проходов." },
      { type: "hold", title: "Тест 6/7 · Стресс-тест базы (7с)", targetHoldSec: 7.0, minDepth: 90, restSec: 4, tts: "Тест шесть. Стресс-тест базы. Вдох и держи семь секунд." },
      { type: "hold", title: "Тест 7/7 · Финальный заглот (5с)", targetHoldSec: 5.0, minDepth: 92, restSec: 3, tts: "Финальный тест семь. До основания, держи пять секунд." },
    ];
    this.reset();
  }

  reset() {
    this.stageIdx = 0;
    this.stageReps = 0;
    this.stageDown = false;
    this.stageHoldMs = 0;
    this.stageGoodMs = 0;
    this.stageStartT = 0;
    this.restLeftMs = 0;
    this.finished = false;
    this.lastT = 0;
  }

  _advanceStage(nowT) {
    this.stageIdx++;
    this.stageReps = 0;
    this.stageDown = false;
    this.stageHoldMs = 0;
    this.stageGoodMs = 0;
    this.stageStartT = nowT;
    if (this.stageIdx >= this.stages.length) {
      this.finished = true;
      return;
    }
    const next = this.stages[this.stageIdx];
    this.restLeftMs = (next.restSec || 2) * 1000;
  }

  onFrame(frame, dtMs, isValid) {
    if (this.finished) return;
    const st = this.stages[this.stageIdx];
    if (!st) { this.finished = true; return; }

    if (this.restLeftMs > 0) {
      this.restLeftMs = Math.max(0, this.restLeftMs - dtMs);
      return;
    }
    if (!isValid) return;

    if (st.type === "reps") {
      if (!this.stageDown && frame.depthPct >= st.minDepth) {
        this.stageDown = true;
      } else if (this.stageDown && frame.depthPct <= st.resetDepth) {
        this.stageDown = false;
        this.stageReps++;
        if (this.stageReps >= st.targetReps) this._advanceStage(this.lastT);
      }
    } else if (st.type === "hold") {
      if (frame.depthPct >= st.minDepth) {
        this.stageHoldMs += dtMs;
        if (this.stageHoldMs >= st.targetHoldSec * 1000) this._advanceStage(this.lastT);
      } else {
        // Gentle decay if slipping off base
        this.stageHoldMs = Math.max(0, this.stageHoldMs - dtMs * 0.5);
      }
    } else if (st.type === "rhythm") {
      const tgt = this._waveDepth(this.lastT, st);
      if (Math.abs(frame.depthPct - tgt) <= this.tolerance + 6) {
        this.stageGoodMs += dtMs;
        if (this.stageGoodMs >= st.targetSec * 1000) this._advanceStage(this.lastT);
      }
    }
  }

  _waveDepth(tSec, st) {
    const localT = Math.max(0, tSec - this.stageStartT);
    const freq = (st.bpm || 40) / 60;
    const w = (1 - Math.cos(2 * Math.PI * freq * localT)) / 2;
    const lo = st.minD ?? 15;
    const hi = st.maxD ?? st.minDepth ?? 80;
    return lo + w * (hi - lo);
  }

  getTarget(tSec) {
    this.lastT = tSec;
    if (this.finished || this.stageIdx >= this.stages.length) {
      return {
        done: true,
        targetDepth: 0,
        tolerance: 25,
        phaseLabel: "Все 7 тестов пройдены ✓",
        cue: "КАЛИБРОВКА ОК!",
        cueType: "ok",
        isRest: true,
        tts: "Калибровка успешно завершена!",
      };
    }

    const st = this.stages[this.stageIdx];

    if (this.restLeftMs > 0) {
      const s = Math.ceil(this.restLeftMs / 1000);
      return {
        done: false,
        targetDepth: 12,
        tolerance: 28,
        phaseLabel: `${st.title} · Старт через ${s}с`,
        cue: `▲ ВДОХ (${s})`,
        cueType: "ok",
        isRest: true,
        tts: st.tts,
      };
    }

    if (st.type === "reps") {
      const d = this._waveDepth(tSec, st);
      return {
        done: false,
        targetDepth: d,
        tolerance: this.tolerance + 6,
        phaseLabel: `${st.title} · Выполнено: ${this.stageReps}/${st.targetReps}`,
        cue: `${this.stageDown ? "▲ ВВЕРХ" : `▼ ДО ${st.minDepth}%`} (${this.stageReps}/${st.targetReps})`,
        cueType: this.stageDown ? "ok" : "warn",
        isRest: false,
        bpm: st.bpm,
        beatPhase: ((tSec - this.stageStartT) * (st.bpm / 60)) % 1,
      };
    }

    if (st.type === "hold") {
      const doneSec = (this.stageHoldMs / 1000).toFixed(1);
      const leftSec = Math.max(0, st.targetHoldSec - this.stageHoldMs / 1000).toFixed(1);
      return {
        done: false,
        targetDepth: st.minDepth + 3,
        tolerance: this.tolerance,
        phaseLabel: `${st.title} · Набрано: ${doneSec} / ${st.targetHoldSec}с`,
        cue: `● ДЕРЖИ (${leftSec}с)`,
        cueType: "hold",
        isRest: false,
      };
    }

    // rhythm
    const d = this._waveDepth(tSec, st);
    const doneSec = (this.stageGoodMs / 1000).toFixed(1);
    return {
      done: false,
      targetDepth: d,
      tolerance: this.tolerance + 4,
      phaseLabel: `${st.title} · В ритме: ${doneSec} / ${st.targetSec}с`,
      cue: `↕ РИТМ ${st.bpm} BPM`,
      cueType: "ok",
      isRest: false,
      bpm: st.bpm,
      beatPhase: ((tSec - this.stageStartT) * (st.bpm / 60)) % 1,
    };
  }
}
