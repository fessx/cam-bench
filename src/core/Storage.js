const KEYS = {
  SETTINGS: "dt_app_settings_v1",
  RECORDS: "dt_app_records_v1",
  TRACKS: "dt_app_tracks_v1",
};

export const DEFAULT_SETTINGS = {
  sourceMode: "mock", // "mock" | "camera" | "hybrid" | "ble"
  toyLengthMm: 160,
  bpm: 36,
  difficulty: "normal", // "easy" | "normal" | "hard"
  maxLives: 3,
  soundOn: true,
  ttsOn: true,
  auditEnabled: true,
  auditFramesPerSession: 4,
  chasterToken: "",
  chasterLockId: "",
  chasterPenaltySec: 300,
  lockBoxPenaltySec: 300,
  auditEndpoint: "",
  calPoints: [],
  faceHRef: 0,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEYS.SETTINGS);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
  } catch (_) {}
}

export function loadRecords() {
  try {
    const raw = localStorage.getItem(KEYS.RECORDS);
    return raw ? JSON.parse(raw) : { bestStreak: 0, bestHoldSec: 0, bestAccuracy: 0, totalReps: 0, sessions: [] };
  } catch (_) {
    return { bestStreak: 0, bestHoldSec: 0, bestAccuracy: 0, totalReps: 0, sessions: [] };
  }
}

export function saveSessionRecord(summary) {
  const rec = loadRecords();
  rec.bestStreak = Math.max(rec.bestStreak || 0, summary.maxCombo || 0);
  rec.bestHoldSec = Math.max(rec.bestHoldSec || 0, summary.longestHoldSec || 0);
  rec.bestAccuracy = Math.max(rec.bestAccuracy || 0, summary.accuracyPct || 0);
  rec.totalReps = (rec.totalReps || 0) + (summary.reps || 0);
  rec.sessions = [summary, ...(rec.sessions || [])].slice(0, 30);
  try {
    localStorage.setItem(KEYS.RECORDS, JSON.stringify(rec));
  } catch (_) {}
  return rec;
}

export function loadChallengeTracks() {
  try {
    const raw = localStorage.getItem(KEYS.TRACKS);
    return raw ? JSON.parse(raw) : [];
  } catch (_) {
    return [];
  }
}

export function saveChallengeTrack(track) {
  const list = loadChallengeTracks().filter((t) => t.id !== track.id);
  list.unshift(track);
  const trimmed = list.slice(0, 15);
  try {
    localStorage.setItem(KEYS.TRACKS, JSON.stringify(trimmed));
  } catch (_) {}
  return trimmed;
}
