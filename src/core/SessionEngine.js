/**
 * SessionEngine: game loop state machine.
 * Tracks accuracy against active Mode target, reps, RPM, deep holds,
 * combo streaks, and cumulative lives/strikes that trigger penalties.
 */
export class SessionEngine {
  constructor({ onPenalty, onCueChange, onHoldTick, onRep, onFinish }) {
    this.onPenalty = onPenalty || (() => {});
    this.onCueChange = onCueChange || (() => {});
    this.onHoldTick = onHoldTick || (() => {});
    this.onRep = onRep || (() => {});
    this.onFinish = onFinish || (() => {});

    this.active = false;
    this.mode = null;
    this.startTs = 0;
    this.elapsedSec = 0;
    this.maxLives = 3;
    this.lives = 3;
    this.penaltiesTriggered = 0;

    this.reps = 0;
    this.repDown = false;
    this.combo = 0;
    this.maxCombo = 0;
    this.currentHoldMs = 0;
    this.longestHoldMs = 0;
    this.lastHoldTickSec = 0;

    this.inTargetMs = 0;
    this.totalEvaluatedMs = 0;
    this.missStreakMs = 0;
    this.strikeCooldownUntil = 0;
    this.lastCueKey = "";
  }

  start(mode, { maxLives = 3 } = {}) {
    this.mode = mode;
    this.maxLives = maxLives;
    this.lives = maxLives;
    this.penaltiesTriggered = 0;
    this.startTs = performance.now();
    this.elapsedSec = 0;
    this.reps = 0;
    this.repDown = false;
    this.combo = 0;
    this.maxCombo = 0;
    this.currentHoldMs = 0;
    this.longestHoldMs = 0;
    this.lastHoldTickSec = 0;
    this.inTargetMs = 0;
    this.totalEvaluatedMs = 0;
    this.missStreakMs = 0;
    this.strikeCooldownUntil = 0;
    this.lastCueKey = "";
    this.active = true;
    if (this.mode && this.mode.reset) this.mode.reset();
  }

  stop() {
    if (!this.active) return null;
    this.active = false;
    const summary = this.getSummary();
    this.onFinish(summary);
    return summary;
  }

  step(frame, antiCheatResult, nowMs) {
    if (!this.active || !this.mode) return null;

    this.elapsedSec = (nowMs - this.startTs) / 1000;
    const dt = frame.dt;
    if (this.mode.onFrame) {
      this.mode.onFrame(frame, dt, antiCheatResult.isValid);
    }
    const target = this.mode.getTarget(this.elapsedSec);

    // Check mode completion
    if (target.done) {
      this.stop();
      return { target, inZone: true, accuracyPct: this.getAccuracyPct() };
    }

    const err = Math.abs(frame.depthPct - target.targetDepth);
    const inZone = antiCheatResult.isValid && err <= target.tolerance;

    // Accuracy & miss tracking (skip during rest/breathe phase)
    if (!target.isRest) {
      this.totalEvaluatedMs += dt;
      if (inZone) {
        this.inTargetMs += dt;
        this.missStreakMs = Math.max(0, this.missStreakMs - dt * 1.5);
      } else {
        this.missStreakMs += dt;
        if (this.missStreakMs >= 2200 && nowMs >= this.strikeCooldownUntil) {
          this.registerStrike("MISS_RHYTHM", nowMs);
          this.missStreakMs = 0;
        }
      }
    } else {
      this.missStreakMs = 0;
    }

    // Cheat immediately costs 1 life (or triggers penalty directly if last life)
    if (antiCheatResult.triggeredCheat) {
      this.registerStrike(`CHEAT:${antiCheatResult.reasons.join("+")}`, nowMs);
    }

    // Rep counting (only on valid frames)
    if (antiCheatResult.isValid) {
      if (!this.repDown && frame.depthPct >= 75) {
        this.repDown = true;
      } else if (this.repDown && frame.depthPct <= 30) {
        this.repDown = false;
        this.reps++;
        this.combo++;
        if (this.combo > this.maxCombo) this.maxCombo = this.combo;
        this.onRep(this.reps, this.combo);
      }

      // Base hold tracking (>= 85%)
      if (frame.depthPct >= 85) {
        this.currentHoldMs += dt;
        if (this.currentHoldMs > this.longestHoldMs) this.longestHoldMs = this.currentHoldMs;
        const sec = Math.floor(this.currentHoldMs / 1000);
        if (sec > this.lastHoldTickSec) {
          this.lastHoldTickSec = sec;
          this.onHoldTick(sec);
        }
      } else {
        this.currentHoldMs = 0;
        this.lastHoldTickSec = 0;
      }
    }

    // Emit cue change for voice/TTS & UI
    const cueKey = `${target.cue}|${target.phaseLabel}`;
    if (cueKey !== this.lastCueKey) {
      this.lastCueKey = cueKey;
      this.onCueChange(target);
    }

    return {
      target,
      inZone,
      accuracyPct: this.getAccuracyPct(),
      rpm: this.elapsedSec > 3 ? Number(((this.reps / this.elapsedSec) * 60).toFixed(1)) : 0,
    };
  }

  registerStrike(reason, nowMs) {
    this.combo = 0;
    this.lives = Math.max(0, this.lives - 1);
    this.strikeCooldownUntil = nowMs + 2500;
    if (this.lives === 0) {
      this.penaltiesTriggered++;
      this.onPenalty({
        reason,
        penaltyNumber: this.penaltiesTriggered,
        elapsedSec: Number(this.elapsedSec.toFixed(1)),
      });
      // Refill lives after penalty fires so session can continue
      this.lives = this.maxLives;
    }
  }

  getAccuracyPct() {
    if (this.totalEvaluatedMs < 200) return 100;
    return Math.round((this.inTargetMs / this.totalEvaluatedMs) * 100);
  }

  getSummary() {
    return {
      modeId: this.mode ? this.mode.id : "unknown",
      modeName: this.mode ? this.mode.name : "Unknown",
      date: new Date().toISOString(),
      durationSec: Number(this.elapsedSec.toFixed(1)),
      reps: this.reps,
      maxCombo: this.maxCombo,
      longestHoldSec: Number((this.longestHoldMs / 1000).toFixed(1)),
      accuracyPct: this.getAccuracyPct(),
      penalties: this.penaltiesTriggered,
    };
  }
}
