/**
 * Mode 4: Video Challenge — replays an extracted ChallengeTrack (or imported .funscript)
 * as a real-time depth target wave, optionally synced with local video playback.
 */
export class VideoChallengeMode {
  constructor(track = null, opts = {}) {
    this.id = "video_challenge";
    this.name = "Видео-челлендж";
    this.tolerance = opts.tolerance ?? 20;
    this.track = track || VideoChallengeMode.createDemoTrack();
  }

  setTrack(track) {
    this.track = track || VideoChallengeMode.createDemoTrack();
  }

  reset() {}

  /**
   * Parse either our ChallengeTrack JSON or standard .funscript ({ actions: [{ at, pos }] })
   */
  static parseTrack(obj, fallbackName = "Imported Track") {
    // Standard Funscript format (pos: 0 = bottom, 100 = top -> invert so 100 = deep!)
    if (obj && Array.isArray(obj.actions) && obj.actions.length >= 2) {
      const actions = [...obj.actions].sort((a, b) => a.at - b.at);
      const durationSec = Math.max(1, actions[actions.length - 1].at / 1000);
      const sampleRateHz = 10;
      const totalSamples = Math.ceil(durationSec * sampleRateHz) + 1;
      const depths = [];
      let aIdx = 0;
      for (let i = 0; i < totalSamples; i++) {
        const ms = (i / sampleRateHz) * 1000;
        while (aIdx < actions.length - 2 && actions[aIdx + 1].at < ms) aIdx++;
        const a = actions[aIdx], b = actions[Math.min(actions.length - 1, aIdx + 1)];
        const span = Math.max(1, b.at - a.at);
        const u = Math.max(0, Math.min(1, (ms - a.at) / span));
        const pos = a.pos + u * (b.pos - a.pos);
        // Funscript convention: pos 0 = deepest (100% depth), pos 100 = tip (0% depth)
        depths.push(Math.round(100 - pos));
      }
      return {
        id: `funscript_${Date.now()}`,
        name: obj.title || fallbackName,
        durationSec: Number(durationSec.toFixed(1)),
        sampleRateHz,
        depths,
      };
    }

    // Native ChallengeTrack format
    if (obj && Array.isArray(obj.depths) && obj.depths.length >= 5) {
      return {
        id: obj.id || `track_${Date.now()}`,
        name: obj.name || fallbackName,
        durationSec: obj.durationSec || Number((obj.depths.length / (obj.sampleRateHz || 10)).toFixed(1)),
        sampleRateHz: obj.sampleRateHz || 10,
        depths: obj.depths,
      };
    }
    throw new Error("Неподдерживаемый формат трека (нужен JSON или .funscript)");
  }

  static toFunscript(track) {
    const hz = track.sampleRateHz || 10;
    const actions = track.depths.map((d, i) => ({
      at: Math.round((i / hz) * 1000),
      pos: Math.max(0, Math.min(100, Math.round(100 - d))),
    }));
    return {
      version: "1.0",
      inverted: false,
      range: 90,
      title: track.name,
      actions,
    };
  }

  static createDemoTrack() {
    const hz = 10;
    const durationSec = 45;
    const depths = [];
    for (let i = 0; i <= durationSec * hz; i++) {
      const t = i / hz;
      let d = 15;
      if (t < 15) {
        d = 15 + 45 * ((1 - Math.cos(2 * Math.PI * 0.7 * t)) / 2);
      } else if (t < 20) {
        d = 92; // 5s deep hold
      } else if (t < 35) {
        d = 20 + 75 * ((1 - Math.cos(2 * Math.PI * 1.05 * (t - 20))) / 2);
      } else if (t < 40) {
        d = 95; // Final 5s hold
      } else {
        d = 15;
      }
      depths.push(Math.round(d));
    }
    return {
      id: "demo_challenge",
      name: "Демо-челлендж (45с)",
      durationSec,
      sampleRateHz: hz,
      depths,
    };
  }

  getTarget(tSec) {
    const tr = this.track;
    if (!tr || tSec >= tr.durationSec) {
      return { done: true, targetDepth: 0, tolerance: this.tolerance, phaseLabel: "Челлендж завершён", cue: "ГОТОВО!", cueType: "ok", isRest: true };
    }

    const hz = tr.sampleRateHz || 10;
    const fIdx = tSec * hz;
    const lo = Math.max(0, Math.min(tr.depths.length - 1, Math.floor(fIdx)));
    const hi = Math.min(tr.depths.length - 1, lo + 1);
    const frac = fIdx - lo;
    const targetDepth = tr.depths[lo] + frac * (tr.depths[hi] - tr.depths[lo]);

    const nextIdx = Math.min(tr.depths.length - 1, lo + 3);
    const delta = tr.depths[nextIdx] - targetDepth;
    const isHold = targetDepth >= 82 && Math.abs(delta) < 6;
    const isRest = targetDepth < 20 && Math.abs(delta) < 5;

    const cue = isHold ? "● ДЕРЖИ!" : (isRest ? "▲ ВДОХ" : (delta > 5 ? "▼ ВНИЗ" : (delta < -5 ? "▲ ВВЕРХ" : "↕ В ТАКТ")));
    const cueType = isHold ? "hold" : (targetDepth >= 75 ? "warn" : "ok");

    return {
      done: false,
      targetDepth,
      tolerance: this.tolerance,
      phaseLabel: `${tr.name} · ${Math.max(0, Math.ceil(tr.durationSec - tSec))}с`,
      cue,
      cueType,
      isRest,
    };
  }
}
