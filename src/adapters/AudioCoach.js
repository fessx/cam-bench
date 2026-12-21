/**
 * AudioCoach: Web Audio API metronome + depth zone tones + hold ticks + Web Speech TTS.
 */
export class AudioCoach {
  constructor() {
    this.ctx = null;
    this.soundOn = true;
    this.ttsOn = true;
    this.lastBeatIdx = -1;
    this.lastSpokenTs = 0;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  tone(freq = 660, durSec = 0.05, gainVal = 0.14, type = "sine") {
    if (!this.soundOn || !this.ctx) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + durSec);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + durSec);
    } catch (_) {}
  }

  metronomeTick(accent = false) {
    this.tone(accent ? 880 : 520, 0.035, accent ? 0.14 : 0.08, "triangle");
  }

  holdTick(sec) {
    this.tone(920 + Math.min(sec, 10) * 35, 0.055, 0.14, "sine");
  }

  repChime() {
    this.tone(740, 0.05, 0.12, "sine");
  }

  penaltyBuzz() {
    this.tone(180, 0.25, 0.22, "sawtooth");
  }

  speak(text) {
    if (!this.ttsOn || !text || typeof speechSynthesis === "undefined") return;
    const now = performance.now();
    if (now - this.lastSpokenTs < 1500) return;
    this.lastSpokenTs = now;
    try {
      speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = "ru-RU";
      utt.rate = 1.08;
      speechSynthesis.speak(utt);
    } catch (_) {}
  }
}
