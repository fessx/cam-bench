import { loadSettings, saveSettings, loadRecords, saveSessionRecord, loadChallengeTracks, saveChallengeTrack } from "./core/Storage.js";
import { AntiCheat } from "./core/AntiCheat.js";
import { SensorFusion } from "./core/SensorFusion.js";
import { SessionEngine } from "./core/SessionEngine.js";
import { RhythmWaveMode } from "./modes/RhythmWaveMode.js";
import { DeepHoldMode } from "./modes/DeepHoldMode.js";
import { PhaseAltMode } from "./modes/PhaseAltMode.js";
import { VideoChallengeMode } from "./modes/VideoChallengeMode.js";
import { VideoExtractor } from "./tools/VideoExtractor.js";
import { MockDepthProvider } from "./providers/MockDepthProvider.js";
import { BleBaseProvider } from "./providers/BleBaseProvider.js";
import { CameraProvider } from "./providers/CameraProvider.js";
import { AudioCoach } from "./adapters/AudioCoach.js";
import { BleLockBoxAdapter } from "./adapters/BleLockBoxAdapter.js";
import { ChasterAdapter } from "./adapters/ChasterAdapter.js";
import { MediaAuditAdapter } from "./adapters/MediaAuditAdapter.js";
import { WaveCanvas } from "./ui/WaveCanvas.js";

const $ = (id) => document.getElementById(id);

const els = {
  mDepth: $("mDepth"), mMm: $("mMm"),
  mAcc: $("mAcc"), mReps: $("mReps"),
  mCombo: $("mCombo"), mHold: $("mHold"),
  mForce: $("mForce"), mSource: $("mSource"),
  stage: $("stage"),
  waveCanvas: $("waveCanvas"),
  cueMain: $("cueMain"), cueSub: $("cueSub"),
  livesBar: $("livesBar"),
  pillBase: $("pillBase"), pillCam: $("pillCam"), pillLock: $("pillLock"),
  pipWrap: $("pipWrap"), camVideo: $("camVideo"), camPreview: $("camPreview"), challengeVideo: $("challengeVideo"),
  mockBar: $("mockBar"), mockRange: $("mockRange"), btnMockAuto: $("btnMockAuto"), btnMockCheat: $("btnMockCheat"),
  modeSel: $("modeSel"), sourceSel: $("sourceSel"), btnPlay: $("btnPlay"), btnSettings: $("btnSettings"),
  btnVideoLab: $("btnVideoLab"), btnAudit: $("btnAudit"),
  drawerSettings: $("drawerSettings"), btnCloseSettings: $("btnCloseSettings"),
  drawerVideo: $("drawerVideo"), btnCloseVideo: $("btnCloseVideo"),
  drawerAudit: $("drawerAudit"), btnCloseAudit: $("btnCloseAudit"),
  bpmRange: $("bpmRange"), bpmVal: $("bpmVal"),
  diffSel: $("diffSel"), livesSel: $("livesSel"), toyLenInput: $("toyLenInput"),
  btnSound: $("btnSound"), btnTts: $("btnTts"),
  btnConnectBase: $("btnConnectBase"), btnTareBase: $("btnTareBase"),
  btnConnectCam: $("btnConnectCam"), btnCaptureFaceRef: $("btnCaptureFaceRef"),
  btnConnectLock: $("btnConnectLock"),
  chasterToken: $("chasterToken"), chasterLockId: $("chasterLockId"), chasterPenSec: $("chasterPenSec"),
  auditEndpoint: $("auditEndpoint"),
  recordsBox: $("recordsBox"),
  // Video Lab
  videoFileInput: $("videoFileInput"), funscriptFileInput: $("funscriptFileInput"),
  videoCalCanvas: $("videoCalCanvas"), btnClearVidPts: $("btnClearVidPts"),
  btnExtractVid: $("btnExtractVid"), btnExportFunscript: $("btnExportFunscript"),
  extractStatus: $("extractStatus"), trackSel: $("trackSel"),
  // Audit Drawer
  auditGrid: $("auditGrid"), auditSummary: $("auditSummary"),
  btnRunRemoteAudit: $("btnRunRemoteAudit"), btnExportAudit: $("btnExportAudit"),
  toast: $("toast"),
};

let settings = loadSettings();
let tracks = loadChallengeTracks();
let activeVideoUrl = null;
let vidCalPoints = [];
let lastSessionSummary = null;
let lastTargetDepth = 20;
let lastBeatIdx = -1;

// Instantiate modules
const mockProvider = new MockDepthProvider();
const bleBaseProvider = new BleBaseProvider();
const cameraProvider = new CameraProvider({ videoEl: els.camVideo, previewCanvasEl: els.camPreview });
const fusion = new SensorFusion({ mockProvider, bleBaseProvider, cameraProvider });
const antiCheat = new AntiCheat({ auditFramesPerSession: settings.auditFramesPerSession });
const audio = new AudioCoach();
const lockBox = new BleLockBoxAdapter();
const chaster = new ChasterAdapter();
const mediaAudit = new MediaAuditAdapter();
const waveCanvas = new WaveCanvas(els.waveCanvas);
const videoExtractor = new VideoExtractor({ getFaceLandmarker: () => cameraProvider.ensureModels() });

const modes = {
  rhythm_wave: new RhythmWaveMode({ bpm: settings.bpm }),
  deep_hold: new DeepHoldMode(),
  phase_alt: new PhaseAltMode(),
  video_challenge: new VideoChallengeMode(tracks[0] || null),
};
let activeMode = modes.rhythm_wave;

function showToast(msg, ms = 2600) {
  els.toast.textContent = msg;
  els.toast.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.toast.classList.remove("show"), ms);
}

function applySettingsToModules() {
  fusion.setMode(settings.sourceMode);
  fusion.setToyLengthMm(settings.toyLengthMm);
  audio.soundOn = settings.soundOn;
  audio.ttsOn = settings.ttsOn;
  chaster.configure(settings.chasterToken, settings.chasterLockId);
  mediaAudit.setEndpoint(settings.auditEndpoint);
  cameraProvider.setCalibration(settings.calPoints, settings.faceHRef);

  const tolMap = { easy: 24, normal: 18, hard: 12 };
  const tol = tolMap[settings.difficulty] || 18;
  modes.rhythm_wave.bpm = settings.bpm;
  modes.rhythm_wave.tolerance = tol;
  modes.deep_hold.tolerance = tol;
  modes.phase_alt.tolerance = tol;
  modes.video_challenge.tolerance = tol + 4;

  els.mockBar.classList.toggle("show", settings.sourceMode === "mock");
  els.sourceSel.value = settings.sourceMode;
  els.bpmRange.value = String(settings.bpm);
  els.bpmVal.textContent = `${settings.bpm} BPM`;
  els.diffSel.value = settings.difficulty;
  els.livesSel.value = String(settings.maxLives);
  els.toyLenInput.value = String(settings.toyLengthMm);
  els.btnSound.textContent = settings.soundOn ? "Звук: Вкл" : "Звук: Выкл";
  els.btnSound.classList.toggle("active", settings.soundOn);
  els.btnTts.textContent = settings.ttsOn ? "Голос (TTS): Вкл" : "Голос (TTS): Выкл";
  els.btnTts.classList.toggle("active", settings.ttsOn);
  els.chasterToken.value = settings.chasterToken;
  els.chasterLockId.value = settings.chasterLockId;
  els.chasterPenSec.value = String(settings.chasterPenaltySec);
  els.auditEndpoint.value = settings.auditEndpoint;
}

function renderLives() {
  const hearts = [];
  for (let i = 0; i < engine.maxLives; i++) {
    hearts.push(`<span class="heart ${i >= engine.lives ? "lost" : ""}">♥</span>`);
  }
  els.livesBar.innerHTML = `${hearts.join("")} <span style="color:var(--muted)">Штрафы: ${engine.penaltiesTriggered}</span>`;
}

function renderRecords() {
  const rec = loadRecords();
  els.recordsBox.textContent = `Рекорды: серия ${rec.bestStreak} · удержание ${rec.bestHoldSec}с · точность ${rec.bestAccuracy}% · всего повт: ${rec.totalReps}`;
}

function renderTrackList() {
  const all = [VideoChallengeMode.createDemoTrack(), ...tracks];
  els.trackSel.innerHTML = "";
  for (const tr of all) {
    const opt = document.createElement("option");
    opt.value = tr.id;
    opt.textContent = `${tr.name} (${tr.durationSec}с)`;
    els.trackSel.appendChild(opt);
  }
}

async function handlePenalty(ev) {
  audio.penaltyBuzz();
  audio.speak("Штраф!");
  renderLives();
  const actions = [];

  if (lockBox.connected) {
    try {
      await lockBox.addPenaltySeconds(settings.lockBoxPenaltySec);
      actions.push(`LockBox +${Math.round(settings.lockBoxPenaltySec / 60)}м`);
    } catch (_) {}
  }
  if (chaster.isConfigured()) {
    try {
      await chaster.updateTime(settings.chasterPenaltySec);
      actions.push(`Chaster +${Math.round(settings.chasterPenaltySec / 60)}м`);
    } catch (e) {
      actions.push("Chaster ошибка");
    }
  }
  const extra = actions.length ? ` (${actions.join(", ")})` : "";
  showToast(`ШТРАФ #${ev.penaltyNumber}: ${ev.reason}${extra}`, 3500);
}

const engine = new SessionEngine({
  onPenalty: handlePenalty,
  onCueChange: (target) => {
    if (target.tts) audio.speak(target.tts);
  },
  onHoldTick: (sec) => {
    audio.holdTick(sec);
  },
  onRep: () => {
    audio.repChime();
  },
  onFinish: (summary) => {
    lastSessionSummary = summary;
    saveSessionRecord(summary);
    renderRecords();
    mediaAudit.setSnapshots(antiCheat.auditSnapshots);
    els.btnAudit.textContent = `Аудит (${antiCheat.auditSnapshots.length})`;
    els.btnPlay.textContent = "▶ Старт";
    els.btnPlay.classList.remove("danger");
    els.btnPlay.classList.add("primary");
    if (!els.challengeVideo.paused) els.challengeVideo.pause();
    showToast(`Финиш! Точность ${summary.accuracyPct}% · Повт: ${summary.reps} · Штрафы: ${summary.penalties}`, 4000);
  },
});

// BLE status indicators
bleBaseProvider.onStatusChange = (on) => {
  els.pillBase.classList.toggle("on", on);
  els.pillBase.textContent = on ? "База: BLE OK" : "База: нет";
  els.btnTareBase.disabled = !on;
};
lockBox.onStatusChange = (on) => {
  els.pillLock.classList.toggle("on", on);
  els.pillLock.textContent = on ? "LockBox: OK" : "LockBox: нет";
};

// --- Event Listeners ---
els.modeSel.addEventListener("change", () => {
  activeMode = modes[els.modeSel.value] || modes.rhythm_wave;
  updatePipVisibility();
});

els.sourceSel.addEventListener("change", async () => {
  settings.sourceMode = els.sourceSel.value;
  saveSettings(settings);
  applySettingsToModules();
  if ((settings.sourceMode === "camera" || settings.sourceMode === "hybrid") && !cameraProvider.active) {
    try {
      showToast("Запуск камеры и MediaPipe...");
      await cameraProvider.start("user");
      els.pillCam.classList.add("on");
      els.pillCam.textContent = "Камера: OK";
    } catch (e) {
      showToast("Ошибка камеры: " + e.message, 3500);
    }
  }
  updatePipVisibility();
});

function updatePipVisibility() {
  const showChallengeVid = els.modeSel.value === "video_challenge" && !!activeVideoUrl;
  const showCam = !showChallengeVid && cameraProvider.active;
  els.challengeVideo.style.display = showChallengeVid ? "block" : "none";
  els.camPreview.style.display = showCam ? "block" : "none";
  els.pipWrap.classList.toggle("show", showChallengeVid || showCam);
}

els.btnPlay.addEventListener("click", () => {
  audio.unlock();
  if (engine.active) {
    engine.stop();
    return;
  }
  applySettingsToModules();
  antiCheat.reset(settings.auditFramesPerSession);
  waveCanvas.reset();
  lastBeatIdx = -1;
  engine.start(activeMode, { maxLives: settings.maxLives });
  renderLives();
  els.btnPlay.textContent = "■ Стоп";
  els.btnPlay.classList.remove("primary");
  els.btnPlay.classList.add("danger");

  if (els.modeSel.value === "video_challenge" && activeVideoUrl) {
    els.challengeVideo.currentTime = 0;
    els.challengeVideo.play().catch(() => {});
  }
  audio.tone(780, 0.08);
});

// Mock controls
els.mockRange.addEventListener("input", () => {
  mockProvider.setAutoFollow(false);
  els.btnMockAuto.classList.remove("active");
  mockProvider.setDepth(Number(els.mockRange.value));
});
els.btnMockAuto.addEventListener("click", () => {
  const next = !mockProvider.autoFollow;
  mockProvider.setAutoFollow(next, () => lastTargetDepth);
  els.btnMockAuto.classList.toggle("active", next);
});
els.btnMockCheat.addEventListener("pointerdown", () => mockProvider.triggerMockCheat(true));
els.btnMockCheat.addEventListener("pointerup", () => mockProvider.triggerMockCheat(false));
els.btnMockCheat.addEventListener("pointerleave", () => mockProvider.triggerMockCheat(false));

// Drawers
function bindDrawer(openBtn, drawer, closeBtn, onOpen) {
  openBtn.addEventListener("click", () => {
    if (onOpen) onOpen();
    drawer.classList.add("open");
  });
  closeBtn.addEventListener("click", () => drawer.classList.remove("open"));
  drawer.addEventListener("click", (e) => {
    if (e.target === drawer) drawer.classList.remove("open");
  });
}
bindDrawer(els.btnSettings, els.drawerSettings, els.btnCloseSettings, renderRecords);
bindDrawer(els.btnVideoLab, els.drawerVideo, els.btnCloseVideo, renderTrackList);
bindDrawer(els.btnAudit, els.drawerAudit, els.btnCloseAudit, renderAuditDrawer);

// Settings inputs
els.bpmRange.addEventListener("input", () => {
  settings.bpm = Number(els.bpmRange.value);
  saveSettings(settings);
  applySettingsToModules();
});
els.diffSel.addEventListener("change", () => {
  settings.difficulty = els.diffSel.value;
  saveSettings(settings);
  applySettingsToModules();
});
els.livesSel.addEventListener("change", () => {
  settings.maxLives = Number(els.livesSel.value);
  saveSettings(settings);
});
els.toyLenInput.addEventListener("change", () => {
  settings.toyLengthMm = Math.max(50, Math.min(400, Number(els.toyLenInput.value) || 160));
  saveSettings(settings);
  applySettingsToModules();
});
els.btnSound.addEventListener("click", () => {
  audio.unlock();
  settings.soundOn = !settings.soundOn;
  saveSettings(settings);
  applySettingsToModules();
});
els.btnTts.addEventListener("click", () => {
  settings.ttsOn = !settings.ttsOn;
  saveSettings(settings);
  applySettingsToModules();
});
[els.chasterToken, els.chasterLockId, els.chasterPenSec, els.auditEndpoint].forEach((inp) => {
  inp.addEventListener("change", () => {
    settings.chasterToken = els.chasterToken.value.trim();
    settings.chasterLockId = els.chasterLockId.value.trim();
    settings.chasterPenaltySec = Math.max(60, Number(els.chasterPenSec.value) || 300);
    settings.auditEndpoint = els.auditEndpoint.value.trim();
    saveSettings(settings);
    applySettingsToModules();
  });
});

// Hardware connection buttons
els.btnConnectBase.addEventListener("click", async () => {
  try {
    await bleBaseProvider.connect();
    showToast("Сенсорная база подключена по BLE!");
  } catch (e) {
    showToast(e.message, 3800);
  }
});
els.btnTareBase.addEventListener("click", async () => {
  try {
    await bleBaseProvider.tare();
    showToast("Ноль датчиков сброшен (Tare OK)");
  } catch (e) {
    showToast("Ошибка Tare: " + e.message);
  }
});
els.btnConnectCam.addEventListener("click", async () => {
  if (cameraProvider.active) {
    cameraProvider.stop();
    els.pillCam.classList.remove("on");
    els.pillCam.textContent = "Камера: выкл";
    updatePipVisibility();
    return;
  }
  try {
    showToast("Загрузка MediaPipe...");
    await cameraProvider.start("user");
    els.pillCam.classList.add("on");
    els.pillCam.textContent = "Камера: OK";
    updatePipVisibility();
    showToast("Камера активна");
  } catch (e) {
    showToast("Ошибка камеры: " + e.message, 3500);
  }
});
els.btnCaptureFaceRef.addEventListener("click", () => {
  const ref = cameraProvider.captureFaceRef();
  if (ref > 0) {
    settings.faceHRef = ref;
    saveSettings(settings);
    showToast(`Эталон лица сохранён (${(ref * 100).toFixed(0)}%)`);
  } else {
    showToast("Лицо не найдено в камере");
  }
});
els.btnConnectLock.addEventListener("click", async () => {
  try {
    await lockBox.connect();
    showToast("Lock Box подключён по BLE!");
  } catch (e) {
    showToast(e.message, 3800);
  }
});

// --- Video Challenge Lab & Funscript ---
const vcalCtx = els.videoCalCanvas.getContext("2d");

function drawVideoCalFrame() {
  const v = els.challengeVideo;
  if (!v.videoWidth) return;
  els.videoCalCanvas.width = Math.min(480, v.videoWidth);
  els.videoCalCanvas.height = Math.round((els.videoCalCanvas.width / v.videoWidth) * v.videoHeight);
  vcalCtx.drawImage(v, 0, 0, els.videoCalCanvas.width, els.videoCalCanvas.height);
  if (vidCalPoints.length > 0) {
    vcalCtx.strokeStyle = "#38bdf8";
    vcalCtx.lineWidth = 3;
    vcalCtx.beginPath();
    vidCalPoints.forEach((p, i) => {
      const x = p.x * els.videoCalCanvas.width;
      const y = p.y * els.videoCalCanvas.height;
      if (i === 0) vcalCtx.moveTo(x, y); else vcalCtx.lineTo(x, y);
    });
    vcalCtx.stroke();
    vidCalPoints.forEach((p, i) => {
      vcalCtx.fillStyle = i === 0 ? "#38bdf8" : (i === vidCalPoints.length - 1 ? "#22c55e" : "#fff");
      vcalCtx.beginPath();
      vcalCtx.arc(p.x * els.videoCalCanvas.width, p.y * els.videoCalCanvas.height, 6, 0, Math.PI * 2);
      vcalCtx.fill();
    });
  }
}

els.videoFileInput.addEventListener("change", async () => {
  const file = els.videoFileInput.files && els.videoFileInput.files[0];
  if (!file) return;
  if (activeVideoUrl) URL.revokeObjectURL(activeVideoUrl);
  activeVideoUrl = URL.createObjectURL(file);
  els.challengeVideo.src = activeVideoUrl;
  await new Promise((res) => { els.challengeVideo.onloadeddata = () => res(); });
  els.challengeVideo.currentTime = Math.min(1, els.challengeVideo.duration / 4);
  await new Promise((res) => { els.challengeVideo.onseeked = () => res(); });
  vidCalPoints = [];
  drawVideoCalFrame();
  els.extractStatus.textContent = `Загружено «${file.name}» (${els.challengeVideo.duration.toFixed(1)}с). Тапните 2–4 точки вдоль оси (0% → 100%).`;
  updatePipVisibility();
});

els.videoCalCanvas.addEventListener("pointerdown", (e) => {
  if (!activeVideoUrl || vidCalPoints.length >= 4) return;
  const r = els.videoCalCanvas.getBoundingClientRect();
  vidCalPoints.push({
    x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
    y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
  });
  drawVideoCalFrame();
  els.extractStatus.textContent = `Точек оси: ${vidCalPoints.length}/4 (минимум 2). Жмите «Извлечь паттерн».`;
});

els.btnClearVidPts.addEventListener("click", () => {
  vidCalPoints = [];
  drawVideoCalFrame();
});

els.btnExtractVid.addEventListener("click", async () => {
  if (!activeVideoUrl || vidCalPoints.length < 2) {
    showToast("Загрузите видео и поставьте 2–4 точки оси");
    return;
  }
  els.btnExtractVid.disabled = true;
  try {
    const fileName = (els.videoFileInput.files[0]?.name || "Видео").replace(/\.[^.]+$/, "");
    const track = await videoExtractor.extract(els.challengeVideo, vidCalPoints, {
      name: fileName,
      onProgress: (pct, cur, tot) => {
        els.extractStatus.textContent = `Анализ видео: ${pct}% (${cur}/${tot} кадров)...`;
      },
    });
    tracks = saveChallengeTrack(track);
    modes.video_challenge.setTrack(track);
    els.modeSel.value = "video_challenge";
    activeMode = modes.video_challenge;
    renderTrackList();
    els.trackSel.value = track.id;
    els.extractStatus.textContent = `Готово! «${track.name}» (${track.durationSec}с, лицо найдено в ${track.detectedPct}% кадров).`;
    showToast("Видео-челлендж создан!");
  } catch (e) {
    els.extractStatus.textContent = "Ошибка: " + e.message;
  } finally {
    els.btnExtractVid.disabled = false;
  }
});

els.funscriptFileInput.addEventListener("change", async () => {
  const file = els.funscriptFileInput.files && els.funscriptFileInput.files[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const track = VideoChallengeMode.parseTrack(parsed, file.name.replace(/\.[^.]+$/, ""));
    tracks = saveChallengeTrack(track);
    modes.video_challenge.setTrack(track);
    els.modeSel.value = "video_challenge";
    activeMode = modes.video_challenge;
    renderTrackList();
    els.trackSel.value = track.id;
    els.extractStatus.textContent = `Импортирован трек «${track.name}» (${track.durationSec}с).`;
    showToast("Трек импортирован!");
  } catch (e) {
    showToast("Ошибка импорта: " + e.message, 3500);
  }
});

els.trackSel.addEventListener("change", () => {
  const all = [VideoChallengeMode.createDemoTrack(), ...tracks];
  const found = all.find((t) => t.id === els.trackSel.value);
  if (found) {
    modes.video_challenge.setTrack(found);
    els.modeSel.value = "video_challenge";
    activeMode = modes.video_challenge;
  }
});

els.btnExportFunscript.addEventListener("click", () => {
  const tr = modes.video_challenge.track;
  if (!tr) return;
  const fs = VideoChallengeMode.toFunscript(tr);
  const blob = new Blob([JSON.stringify(fs)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${tr.name.replace(/\s+/g, "_")}.funscript`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
});

// --- Audit Drawer ---
function renderAuditDrawer() {
  const snaps = mediaAudit.lastSnapshots;
  els.auditSummary.textContent = snaps.length
    ? `Снято ${snaps.length} случайных кадров за последнюю сессию. Хранятся только локально в памяти.`
    : "Пока нет кадров аудита (активируйте камеру и проведите сессию).";
  els.auditGrid.innerHTML = "";
  for (const s of snaps) {
    const card = document.createElement("div");
    card.className = "audit-card";
    card.innerHTML = `
      <img src="${s.dataUrl}" alt="Audit frame" />
      <div class="meta">D:${s.depthPct}% ${s.reasons.length ? "· " + s.reasons.join(",") : "· OK"}</div>
    `;
    els.auditGrid.appendChild(card);
  }
}

els.btnRunRemoteAudit.addEventListener("click", async () => {
  try {
    const res = await mediaAudit.runRemoteAudit();
    showToast("Ответ сервера аудита: " + JSON.stringify(res).slice(0, 80), 4000);
  } catch (e) {
    showToast(e.message, 3500);
  }
});
els.btnExportAudit.addEventListener("click", () => {
  mediaAudit.exportAuditJson(lastSessionSummary);
});

// --- Main Loop ---
window.addEventListener("resize", () => waveCanvas.resize());

function tick(nowMs) {
  requestAnimationFrame(tick);

  if (cameraProvider.active) {
    cameraProvider.update(nowMs);
  }

  const frame = fusion.getFrame(nowMs);
  const snapFn = settings.auditEnabled && cameraProvider.active
    ? () => cameraProvider.captureSnapshotDataUrl()
    : null;

  let inZone = true;
  let isCheat = false;
  let target = activeMode.getTarget(engine.active ? engine.elapsedSec : 0);

  if (engine.active) {
    const ac = antiCheat.evaluate(frame, frame.dt, nowMs, snapFn);
    isCheat = !ac.isValid;
    const stepRes = engine.step(frame, ac, nowMs);
    if (stepRes) {
      target = stepRes.target;
      inZone = stepRes.inZone;
      lastTargetDepth = target.targetDepth;
      els.mAcc.textContent = `${stepRes.accuracyPct}%`;
      els.mReps.textContent = `Повт: ${engine.reps} (${stepRes.rpm}/м)`;
    }

    // Metronome tick on rhythm wave half-beats
    if (typeof target.beatPhase === "number") {
      const beatIdx = Math.floor(engine.elapsedSec * (target.bpm / 60) * 2);
      if (beatIdx !== lastBeatIdx) {
        lastBeatIdx = beatIdx;
        audio.metronomeTick(beatIdx % 2 === 0);
      }
    }

    waveCanvas.pushSample(engine.elapsedSec, frame.depthPct, inZone, isCheat);
    renderLives();

    // Update big visual cues
    els.cueMain.className = "cue-main " + (isCheat ? "cue-bad" : `cue-${target.cueType || "ok"}`);
    els.cueMain.textContent = isCheat ? `✖ ЧИТ: ${ac.reasons[0]}` : target.cue;
    els.cueSub.textContent = target.phaseLabel;
  } else {
    els.cueMain.className = "cue-main";
    els.cueMain.textContent = activeMode.name;
    els.cueSub.textContent = "Нажмите «▶ Старт» для начала сессии";
  }

  // HUD updates
  els.mDepth.textContent = `${Math.round(frame.depthPct)}%`;
  els.mMm.textContent = `${frame.depthMm} мм`;
  els.mCombo.textContent = `×${engine.combo}`;
  els.mHold.textContent = `Удерж: ${(engine.currentHoldMs / 1000).toFixed(1)}с`;
  els.mForce.textContent = frame.forceGrams !== null ? `${frame.forceGrams} г` : "--";
  els.mSource.textContent = frame.source.toUpperCase();

  els.stage.classList.remove("state-ok", "state-warn", "state-bad");
  if (engine.active) {
    els.stage.classList.add(isCheat ? "state-bad" : (inZone ? "state-ok" : "state-warn"));
  }

  waveCanvas.render({
    mode: activeMode,
    nowSec: engine.active ? engine.elapsedSec : 0,
    currentDepth: frame.depthPct,
    inZone,
    isCheat,
    active: engine.active,
  });
}

// Init
applySettingsToModules();
renderLives();
renderTrackList();
renderRecords();
requestAnimationFrame(tick);
