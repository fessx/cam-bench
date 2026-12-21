import { loadSettings, saveSettings, loadRecords, saveSessionRecord, loadChallengeTracks, saveChallengeTrack } from "./core/Storage.js";
import { AntiCheat } from "./core/AntiCheat.js";
import { SensorFusion } from "./core/SensorFusion.js";
import { SessionEngine } from "./core/SessionEngine.js";
import { RhythmWaveMode } from "./modes/RhythmWaveMode.js";
import { DeepHoldMode } from "./modes/DeepHoldMode.js";
import { PhaseAltMode } from "./modes/PhaseAltMode.js";
import { CalibrationTesterMode } from "./modes/CalibrationTesterMode.js";
import { VideoChallengeMode } from "./modes/VideoChallengeMode.js";
import { VideoExtractor, sampleKeyframeAxis } from "./tools/VideoExtractor.js?v=5";
import { VideoOverlayRenderer } from "./tools/VideoOverlayRenderer.js?v=5";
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
  toast: $("toast"),
  camVideo: $("camVideo"), challengeVideo: $("challengeVideo"),
  tabbar: $("tabbar"),
  scrHome: $("scrHome"), scrSetup: $("scrSetup"), scrPlay: $("scrPlay"), scrDevices: $("scrDevices"), scrAudit: $("scrAudit"),
  // Home
  chipSource: $("chipSource"), chipBase: $("chipBase"), chipCam: $("chipCam"), chipLock: $("chipLock"),
  tagWaveBpm: $("tagWaveBpm"), homeRecords: $("homeRecords"),
  // Setup
  btnSetupBack: $("btnSetupBack"), setupTitle: $("setupTitle"), setupDescBox: $("setupDescBox"),
  setupStandardParams: $("setupStandardParams"), fieldBpm: $("fieldBpm"),
  bpmRange: $("bpmRange"), bpmVal: $("bpmVal"), diffSel: $("diffSel"), livesSel: $("livesSel"),
  btnSound: $("btnSound"), btnTts: $("btnTts"),
  setupVideoStudio: $("setupVideoStudio"), trackSel: $("trackSel"),
  videoFileInput: $("videoFileInput"), funscriptFileInput: $("funscriptFileInput"),
  videoStudioCanvas: $("videoStudioCanvas"), extractStatus: $("extractStatus"),
  vidScrub: $("vidScrub"), vidTimeLbl: $("vidTimeLbl"), kfInterpSel: $("kfInterpSel"), kfList: $("kfList"),
  btnPt0: $("btnPt0"), btnPt1: $("btnPt1"), btnPt2: $("btnPt2"), btnPt3: $("btnPt3"), clipLenSel: $("clipLenSel"),
  btnSaveKf: $("btnSaveKf"), btnClearVidPts: $("btnClearVidPts"), btnExtractVid: $("btnExtractVid"), btnInvertTrack: $("btnInvertTrack"),
  btnPreviewOverlay: $("btnPreviewOverlay"), btnVidMute: $("btnVidMute"), btnExportOverlayVid: $("btnExportOverlayVid"), btnExportFunscript: $("btnExportFunscript"),
  btnLaunchPlay: $("btnLaunchPlay"),
  // Play
  mDepth: $("mDepth"), mAcc: $("mAcc"), mReps: $("mReps"), mHold: $("mHold"),
  playStage: $("playStage"), waveCanvas: $("waveCanvas"), playVideoCanvas: $("playVideoCanvas"),
  cueMain: $("cueMain"), cueSub: $("cueSub"), livesBar: $("livesBar"),
  mockBar: $("mockBar"), mockRange: $("mockRange"), btnMockAuto: $("btnMockAuto"), btnMockCheat: $("btnMockCheat"),
  btnStopPlay: $("btnStopPlay"),
  // Devices
  sourceSel: $("sourceSel"), toyLenInput: $("toyLenInput"),
  btnConnectBase: $("btnConnectBase"), btnTareBase: $("btnTareBase"),
  btnConnectCam: $("btnConnectCam"), btnCaptureFaceRef: $("btnCaptureFaceRef"),
  btnConnectLock: $("btnConnectLock"),
  chasterToken: $("chasterToken"), chasterLockId: $("chasterLockId"), chasterPenSec: $("chasterPenSec"), auditEndpoint: $("auditEndpoint"),
  // Records & Audit
  recordsBox: $("recordsBox"), auditSummary: $("auditSummary"), auditGrid: $("auditGrid"),
  btnRunRemoteAudit: $("btnRunRemoteAudit"), btnExportAudit: $("btnExportAudit"),
};

let settings = loadSettings();
let tracks = loadChallengeTracks();
let activeVideoUrl = null;
let vidKeyframes = []; // Array<{ t: number, pts: [{x,y}, ...] }>
let pendingSlots = [null, null, null, null]; // [Головка, Ствол, Горло, По яйца]
let activePtSlot = 0;
let previewOverlayActive = false;
let lastSessionSummary = null;
let lastTargetDepth = 20;
let lastBeatIdx = -1;

// Modules
const mockProvider = new MockDepthProvider();
const bleBaseProvider = new BleBaseProvider();
const cameraProvider = new CameraProvider({ videoEl: els.camVideo, previewCanvasEl: null });
const fusion = new SensorFusion({ mockProvider, bleBaseProvider, cameraProvider });
const antiCheat = new AntiCheat({ auditFramesPerSession: settings.auditFramesPerSession });
const audio = new AudioCoach();
const lockBox = new BleLockBoxAdapter();
const chaster = new ChasterAdapter();
const mediaAudit = new MediaAuditAdapter();
const waveCanvas = new WaveCanvas(els.waveCanvas);
const studioRenderer = new VideoOverlayRenderer(els.videoStudioCanvas);
const playVideoRenderer = new VideoOverlayRenderer(els.playVideoCanvas);
const videoExtractor = new VideoExtractor({ getFaceLandmarker: () => cameraProvider.ensureModels() });

const modes = {
  rhythm_wave: new RhythmWaveMode({ bpm: settings.bpm }),
  deep_hold: new DeepHoldMode(),
  phase_alt: new PhaseAltMode(),
  calibration_tester: new CalibrationTesterMode(),
  video_challenge: new VideoChallengeMode(tracks[0] || null),
};
const MODE_META = {
  rhythm_wave: { title: "🌊 Ритм-волна", desc: "Следуй курсором внутри голубого коридора под звуковой метроном. Темп плавно растёт от стартового BPM." },
  deep_hold: { title: "⏱ Задержка у базы", desc: "5 раундов прогрессивного удержания у основания (3→5→7→10→12с) с чёткими паузами на вдох." },
  phase_alt: { title: "🔁 Чередование фаз", desc: "6 циклов: 3 быстрых прохода до середины (55%), затем глубокий заглот до основания с удержанием." },
  calibration_tester: { title: "🛠 Тестер / Калибровка", desc: "Ты — тестер: система выдаст 7 разных калибровочных тестов (50%, 75%, ритм, удержание 4с, быстрый импульс, стресс-тест 7с, финал). Следующий тест открывается после выполнения текущего!" },
  video_challenge: { title: "🎬 Видео-челлендж", desc: "Загрузи видео, поставь 2–5 точек по длине на разных моментах (или 0 точек для Авто), сними ритм, смотри весь ролик онлайн с волной или скачай готовое видео." },
};
let selectedModeId = "rhythm_wave";
let activeMode = modes.rhythm_wave;

function showToast(msg, ms = 2800) {
  els.toast.textContent = msg;
  els.toast.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => els.toast.classList.remove("show"), ms);
}

// --- Screen Navigation ---
function showScreen(screenId) {
  [els.scrHome, els.scrSetup, els.scrPlay, els.scrDevices, els.scrAudit].forEach((s) => {
    s.classList.toggle("active", s.id === screenId);
  });
  const hideTabs = screenId === "scrPlay" || screenId === "scrSetup";
  els.tabbar.classList.toggle("hidden", hideTabs);
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === screenId);
  });
  if (screenId === "scrPlay") setTimeout(() => waveCanvas.resize(), 30);
  if (screenId === "scrAudit") renderAuditTab();
  if (screenId === "scrHome") renderRecords();
}

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    stopStudioPreview();
    showScreen(btn.dataset.tab);
  });
});

document.querySelectorAll(".mode-card").forEach((card) => {
  card.addEventListener("click", () => openModeSetup(card.dataset.mode));
});

els.chipSource.addEventListener("click", () => showScreen("scrDevices"));
els.btnSetupBack.addEventListener("click", () => {
  stopStudioPreview();
  showScreen("scrHome");
});

function openModeSetup(modeId) {
  selectedModeId = modeId;
  activeMode = modes[modeId] || modes.rhythm_wave;
  const meta = MODE_META[modeId] || MODE_META.rhythm_wave;
  els.setupTitle.textContent = meta.title;
  els.setupDescBox.textContent = meta.desc;
  els.fieldBpm.style.display = modeId === "rhythm_wave" ? "flex" : "none";
  els.setupVideoStudio.style.display = modeId === "video_challenge" ? "flex" : "none";
  if (modeId === "video_challenge") {
    renderTrackList();
    renderKeyframeChips();
    if (activeVideoUrl) redrawStudioFrame();
  }
  showScreen("scrSetup");
}

function applySettings() {
  fusion.setMode(settings.sourceMode);
  fusion.setToyLengthMm(settings.toyLengthMm);
  audio.soundOn = settings.soundOn;
  audio.ttsOn = settings.ttsOn;
  chaster.configure(settings.chasterToken, settings.chasterLockId);
  mediaAudit.setEndpoint(settings.auditEndpoint);
  cameraProvider.setCalibration(settings.calPoints, settings.faceHRef);

  const tol = { easy: 24, normal: 18, hard: 12 }[settings.difficulty] || 18;
  modes.rhythm_wave.bpm = settings.bpm;
  modes.rhythm_wave.tolerance = tol;
  modes.deep_hold.tolerance = tol;
  modes.phase_alt.tolerance = tol;
  modes.video_challenge.tolerance = tol + 4;

  const srcNames = { mock: "Эмулятор", hybrid: "Гибрид", ble: "База BLE", camera: "Камера" };
  els.chipSource.textContent = `Источник: ${srcNames[settings.sourceMode] || settings.sourceMode}`;
  els.tagWaveBpm.textContent = `${settings.bpm} BPM`;
  els.sourceSel.value = settings.sourceMode;
  els.bpmRange.value = String(settings.bpm);
  els.bpmVal.textContent = `${settings.bpm} BPM`;
  els.diffSel.value = settings.difficulty;
  els.livesSel.value = String(settings.maxLives);
  els.toyLenInput.value = String(settings.toyLengthMm);
  els.btnSound.classList.toggle("active", settings.soundOn);
  els.btnTts.classList.toggle("active", settings.ttsOn);
  els.mockBar.classList.toggle("show", settings.sourceMode === "mock");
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
  const txt = rec.sessions && rec.sessions.length
    ? `Сессий: ${rec.sessions.length} · Лучшая серия: ${rec.bestStreak} · Макс. удержание: ${rec.bestHoldSec}с · Точность: ${rec.bestAccuracy}% · Всего повт: ${rec.totalReps}`
    : "Пока нет завершённых сессий — выбери режим выше и попробуй!";
  els.homeRecords.textContent = txt;
  els.recordsBox.textContent = txt;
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
  if (modes.video_challenge.track) els.trackSel.value = modes.video_challenge.track.id;
}

function renderAuditTab() {
  renderRecords();
  const snaps = mediaAudit.lastSnapshots;
  els.auditSummary.textContent = snaps.length
    ? `Снято ${snaps.length} случайных кадров за последнюю сессию (хранятся только локально).`
    : "Кадров пока нет (включите камеру в «Устройства» и проведите сессию).";
  els.auditGrid.innerHTML = "";
  for (const s of snaps) {
    const card = document.createElement("div");
    card.className = "audit-card";
    card.innerHTML = `<img src="${s.dataUrl}" alt="Audit" /><div class="meta">D:${s.depthPct}% ${s.reasons.length ? "· " + s.reasons[0] : "· OK"}</div>`;
    els.auditGrid.appendChild(card);
  }
}

async function handlePenalty(ev) {
  audio.penaltyBuzz();
  audio.speak("Штраф!");
  renderLives();
  const actions = [];
  if (lockBox.connected) {
    try { await lockBox.addPenaltySeconds(settings.lockBoxPenaltySec); actions.push(`LockBox +${Math.round(settings.lockBoxPenaltySec / 60)}м`); } catch (_) {}
  }
  if (chaster.isConfigured()) {
    try { await chaster.updateTime(settings.chasterPenaltySec); actions.push(`Chaster +${Math.round(settings.chasterPenaltySec / 60)}м`); } catch (_) { actions.push("Chaster ошибка"); }
  }
  showToast(`ШТРАФ #${ev.penaltyNumber}: ${ev.reason}${actions.length ? " (" + actions.join(", ") + ")" : ""}`, 3500);
}

const engine = new SessionEngine({
  onPenalty: handlePenalty,
  onCueChange: (target) => { if (target.tts) audio.speak(target.tts); },
  onHoldTick: (sec) => audio.holdTick(sec),
  onRep: () => audio.repChime(),
  onFinish: (summary) => {
    lastSessionSummary = summary;
    saveSessionRecord(summary);
    mediaAudit.setSnapshots(antiCheat.auditSnapshots);
    if (!els.challengeVideo.paused) els.challengeVideo.pause();
    showToast(`Готово! Точность ${summary.accuracyPct}% · Повт: ${summary.reps} · Штрафы: ${summary.penalties}`, 4000);
    showScreen("scrHome");
  },
});

// BLE status
bleBaseProvider.onStatusChange = (on) => {
  els.chipBase.classList.toggle("on", on);
  els.chipBase.textContent = on ? "База BLE: OK" : "База BLE: нет";
  els.btnTareBase.disabled = !on;
};
lockBox.onStatusChange = (on) => {
  els.chipLock.classList.toggle("on", on);
  els.chipLock.textContent = on ? "LockBox: OK" : "LockBox: нет";
};

// --- Launch / Stop Play ---
els.btnLaunchPlay.addEventListener("click", () => {
  stopStudioPreview();
  audio.unlock();
  applySettings();
  antiCheat.reset(settings.auditFramesPerSession);
  waveCanvas.reset();
  lastBeatIdx = -1;

  const useVideoCanvas = selectedModeId === "video_challenge" && !!activeVideoUrl;
  els.waveCanvas.style.display = useVideoCanvas ? "none" : "block";
  els.playVideoCanvas.style.display = useVideoCanvas ? "block" : "none";

  showScreen("scrPlay");
  engine.start(activeMode, { maxLives: settings.maxLives });
  renderLives();

  if (useVideoCanvas) {
    els.challengeVideo.currentTime = 0;
    els.challengeVideo.play().catch(() => {});
  }
  audio.tone(780, 0.08);
});

els.btnStopPlay.addEventListener("click", () => {
  if (engine.active) engine.stop();
  else showScreen("scrHome");
});

// Mock bar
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

// Settings bindings
els.bpmRange.addEventListener("input", () => { settings.bpm = Number(els.bpmRange.value); saveSettings(settings); applySettings(); });
els.diffSel.addEventListener("change", () => { settings.difficulty = els.diffSel.value; saveSettings(settings); applySettings(); });
els.livesSel.addEventListener("change", () => { settings.maxLives = Number(els.livesSel.value); saveSettings(settings); });
els.btnSound.addEventListener("click", () => { audio.unlock(); settings.soundOn = !settings.soundOn; saveSettings(settings); applySettings(); });
els.btnTts.addEventListener("click", () => { settings.ttsOn = !settings.ttsOn; saveSettings(settings); applySettings(); });
els.sourceSel.addEventListener("change", async () => {
  settings.sourceMode = els.sourceSel.value;
  saveSettings(settings);
  applySettings();
  if ((settings.sourceMode === "camera" || settings.sourceMode === "hybrid") && !cameraProvider.active) {
    try {
      showToast("Запуск камеры...");
      await cameraProvider.start("user");
      els.chipCam.classList.add("on");
      els.chipCam.textContent = "Камера: OK";
    } catch (e) { showToast("Ошибка камеры: " + e.message, 3500); }
  }
});
els.toyLenInput.addEventListener("change", () => { settings.toyLengthMm = Math.max(50, Math.min(400, Number(els.toyLenInput.value) || 160)); saveSettings(settings); applySettings(); });
[els.chasterToken, els.chasterLockId, els.chasterPenSec, els.auditEndpoint].forEach((inp) => {
  inp.addEventListener("change", () => {
    settings.chasterToken = els.chasterToken.value.trim();
    settings.chasterLockId = els.chasterLockId.value.trim();
    settings.chasterPenaltySec = Math.max(60, Number(els.chasterPenSec.value) || 300);
    settings.auditEndpoint = els.auditEndpoint.value.trim();
    saveSettings(settings);
    applySettings();
  });
});

// Device buttons
els.btnConnectBase.addEventListener("click", async () => {
  try { await bleBaseProvider.connect(); showToast("Сенсорная база подключена!"); } catch (e) { showToast(e.message, 3800); }
});
els.btnTareBase.addEventListener("click", async () => {
  try { await bleBaseProvider.tare(); showToast("Ноль датчиков сброшен!"); } catch (e) { showToast(e.message); }
});
els.btnConnectCam.addEventListener("click", async () => {
  if (cameraProvider.active) {
    cameraProvider.stop();
    els.chipCam.classList.remove("on");
    els.chipCam.textContent = "Камера: выкл";
    showToast("Камера выключена");
    return;
  }
  try {
    showToast("Загрузка MediaPipe...");
    await cameraProvider.start("user");
    els.chipCam.classList.add("on");
    els.chipCam.textContent = "Камера: OK";
    showToast("Камера активна");
  } catch (e) { showToast("Ошибка камеры: " + e.message, 3500); }
});
els.btnCaptureFaceRef.addEventListener("click", () => {
  const ref = cameraProvider.captureFaceRef();
  if (ref > 0) { settings.faceHRef = ref; saveSettings(settings); showToast(`Эталон лица сохранён (${(ref * 100).toFixed(0)}%)`); }
  else showToast("Лицо не найдено в камере");
});
els.btnConnectLock.addEventListener("click", async () => {
  try { await lockBox.connect(); showToast("Lock Box подключён!"); } catch (e) { showToast(e.message, 3800); }
});

// --- Video Studio (Keyframes + Auto-PCA + Live Overlay + Download Video) ---
function fmtSec(s) {
  const sec = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

const PT_NAMES = ["Головка", "Ствол", "Горло", "По яйца"];
const PT_ICONS = ["🔵", "🟡", "🟠", "🟢"];
const ptBtns = [els.btnPt0, els.btnPt1, els.btnPt2, els.btnPt3];

function countPlacedSlots() {
  return pendingSlots.filter(Boolean).length;
}

function updatePtButtons() {
  const n = countPlacedSlots();
  ptBtns.forEach((btn, i) => {
    const placed = !!pendingSlots[i];
    btn.textContent = `${placed ? "✓" : PT_ICONS[i]} ${PT_NAMES[i]}`;
    btn.classList.toggle("active", i === activePtSlot);
  });
  els.btnSaveKf.textContent = `✓ Кадр (${n}/4)`;
  els.btnSaveKf.classList.toggle("active", n >= 2);
}

ptBtns.forEach((btn, i) => {
  btn.addEventListener("click", () => {
    activePtSlot = i;
    updatePtButtons();
    els.extractStatus.textContent = `Выбрана точка «${PT_NAMES[i]}» — тапни нужное место прямо на видео.`;
  });
});

function redrawStudioFrame() {
  if (!activeVideoUrl || !els.challengeVideo.videoWidth) return;
  const curT = els.challengeVideo.currentTime || 0;
  els.vidTimeLbl.textContent = `${fmtSec(curT)} / ${fmtSec(els.challengeVideo.duration)}`;
  if (previewOverlayActive) {
    studioRenderer.drawFrame(els.challengeVideo, modes.video_challenge.track, [], modes.video_challenge.track?.name || "");
    return;
  }
  const activePts = countPlacedSlots() > 0
    ? pendingSlots
    : sampleKeyframeAxis(vidKeyframes, curT, els.kfInterpSel.value);
  studioRenderer.drawFrame(els.challengeVideo, null, activePts || []);
}

function renderKeyframeChips() {
  els.kfList.innerHTML = "";
  if (vidKeyframes.length === 0) {
    els.kfList.innerHTML = `<span style="font-size:10px; color:var(--muted);">Ключевых точек: 0 (включится Авто-режим без точек)</span>`;
    return;
  }
  vidKeyframes.sort((a, b) => a.t - b.t);
  vidKeyframes.forEach((kf, idx) => {
    const chip = document.createElement("span");
    chip.className = "chip accent";
    chip.textContent = `◆ ${fmtSec(kf.t)} ×`;
    chip.title = "Тап: перейти · Повторно: удалить";
    chip.addEventListener("click", async () => {
      if (Math.abs((els.challengeVideo.currentTime || 0) - kf.t) < 0.4) {
        vidKeyframes.splice(idx, 1);
        renderKeyframeChips();
        redrawStudioFrame();
      } else {
        els.challengeVideo.currentTime = kf.t;
        els.vidScrub.value = String(kf.t);
        await new Promise((r) => { els.challengeVideo.onseeked = () => r(); });
        redrawStudioFrame();
      }
    });
    els.kfList.appendChild(chip);
  });
}

function stopStudioPreview() {
  previewOverlayActive = false;
  els.btnPreviewOverlay.classList.remove("active");
  els.btnPreviewOverlay.textContent = "▶ Смотреть весь ролик";
  if (!engine.active && !els.challengeVideo.paused) els.challengeVideo.pause();
}

function commitPendingKeyframe() {
  const dense = pendingSlots.filter(Boolean);
  if (dense.length < 2) {
    showToast("Поставь минимум 2 точки (лучше все 4: Головка → По яйца)");
    return;
  }
  const curT = Number((els.challengeVideo.currentTime || 0).toFixed(2));
  vidKeyframes = vidKeyframes.filter((kf) => Math.abs(kf.t - curT) > 0.5);
  vidKeyframes.push({ t: curT, pts: dense });
  pendingSlots = [null, null, null, null];
  activePtSlot = 0;
  updatePtButtons();
  renderKeyframeChips();
  redrawStudioFrame();
  els.extractStatus.textContent = `Кадр на ${fmtSec(curT)} (${dense.length} тчк) сохранён! Перемотай ролик, чтобы добавить ещё, или жми «⚡ Снять ритм».`;
}

els.btnSaveKf.addEventListener("click", commitPendingKeyframe);

els.btnVidMute.addEventListener("click", () => {
  els.challengeVideo.muted = !els.challengeVideo.muted;
  els.btnVidMute.textContent = els.challengeVideo.muted ? "🔇" : "🔊";
});

els.videoFileInput.addEventListener("change", async () => {
  const file = els.videoFileInput.files && els.videoFileInput.files[0];
  if (!file) return;
  stopStudioPreview();
  if (activeVideoUrl) URL.revokeObjectURL(activeVideoUrl);
  activeVideoUrl = URL.createObjectURL(file);
  els.challengeVideo.src = activeVideoUrl;
  await new Promise((res) => { els.challengeVideo.onloadeddata = () => res(); });
  els.vidScrub.max = String(Math.max(0.1, els.challengeVideo.duration || 10));
  const startT = Math.min(1, (els.challengeVideo.duration || 4) / 4);
  els.challengeVideo.currentTime = startT;
  els.vidScrub.value = String(startT);
  await new Promise((res) => { els.challengeVideo.onseeked = () => res(); });
  vidKeyframes = [];
  pendingSlots = [null, null, null, null];
  activePtSlot = 0;
  updatePtButtons();
  renderKeyframeChips();
  redrawStudioFrame();
  els.extractStatus.textContent = `Загружено «${file.name}» (${fmtSec(els.challengeVideo.duration)}). Тапни на «Головка», затем Ствол → Горло → По яйца.`;
});

els.vidScrub.addEventListener("input", async () => {
  if (!activeVideoUrl) return;
  pendingSlots = [null, null, null, null];
  activePtSlot = 0;
  updatePtButtons();
  els.challengeVideo.currentTime = Number(els.vidScrub.value);
  await new Promise((r) => { els.challengeVideo.onseeked = () => r(); });
  redrawStudioFrame();
});

els.kfInterpSel.addEventListener("change", () => redrawStudioFrame());

els.videoStudioCanvas.addEventListener("pointerdown", (e) => {
  if (!activeVideoUrl || previewOverlayActive) return;
  const r = els.videoStudioCanvas.getBoundingClientRect();
  pendingSlots[activePtSlot] = {
    x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
    y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
  };
  // Advance to next empty slot
  const nextEmpty = pendingSlots.findIndex((p, idx) => !p && idx > activePtSlot);
  const anyEmpty = nextEmpty !== -1 ? nextEmpty : pendingSlots.findIndex((p) => !p);
  if (anyEmpty === -1) {
    commitPendingKeyframe();
  } else {
    activePtSlot = anyEmpty;
    updatePtButtons();
    els.extractStatus.textContent = `Точка поставлена! Теперь тапни на «${PT_NAMES[activePtSlot]}».`;
    redrawStudioFrame();
  }
});

els.btnClearVidPts.addEventListener("click", () => {
  stopStudioPreview();
  vidKeyframes = [];
  pendingSlots = [null, null, null, null];
  activePtSlot = 0;
  updatePtButtons();
  renderKeyframeChips();
  redrawStudioFrame();
});

els.btnExtractVid.addEventListener("click", async () => {
  if (!activeVideoUrl) {
    showToast("Сначала загрузи видео");
    return;
  }
  if (countPlacedSlots() >= 2) commitPendingKeyframe();
  stopStudioPreview();
  els.btnExtractVid.disabled = true;
  try {
    const fileName = (els.videoFileInput.files[0]?.name || "Видео").replace(/\.[^.]+$/, "");
    const maxDur = Number(els.clipLenSel.value);
    const startSec = maxDur > 0 && maxDur <= 60 ? (els.challengeVideo.currentTime || 0) : 0;
    const track = await videoExtractor.extract(els.challengeVideo, vidKeyframes, {
      startSec,
      maxDurationSec: maxDur,
      interpMode: els.kfInterpSel.value,
      name: fileName,
      onProgress: (pct, cur, tot) => { els.extractStatus.textContent = `Анализ (${vidKeyframes.length ? "4 точки" : "Авто"}): ${pct}% (${cur}/${tot})...`; },
    });
    tracks = saveChallengeTrack(track);
    modes.video_challenge.setTrack(track);
    renderTrackList();
    els.extractStatus.textContent = `Ритм снят [${track.modeUsed}]! ${track.durationSec}с (лицо ${track.detectedPct}%). Жми «▶ Смотреть весь ролик»!`;
    els.challengeVideo.currentTime = track.startSec || 0;
    els.vidScrub.value = String(track.startSec || 0);
    await new Promise((r) => { els.challengeVideo.onseeked = () => r(); });
    studioRenderer.drawFrame(els.challengeVideo, track, [], track.name);
    showToast("Ритм успешно снят!");
  } catch (e) {
    els.extractStatus.textContent = "Ошибка: " + e.message;
  } finally {
    els.btnExtractVid.disabled = false;
  }
});

els.btnInvertTrack.addEventListener("click", () => {
  const tr = modes.video_challenge.track;
  if (!tr || !tr.depths) return;
  tr.depths = tr.depths.map((d) => Math.max(0, Math.min(100, 100 - d)));
  tracks = saveChallengeTrack(tr);
  if (activeVideoUrl) studioRenderer.drawFrame(els.challengeVideo, tr, [], tr.name);
  showToast("Волна перевёрнута (0% ↔ 100%)");
});

els.btnPreviewOverlay.addEventListener("click", async () => {
  if (!activeVideoUrl || !modes.video_challenge.track) {
    showToast("Сначала загрузи видео и сними/импортируй ритм");
    return;
  }
  if (previewOverlayActive) {
    stopStudioPreview();
    return;
  }
  previewOverlayActive = true;
  els.btnPreviewOverlay.classList.add("active");
  els.btnPreviewOverlay.textContent = "⏸ Пауза";
  const trStart = modes.video_challenge.track.startSec || 0;
  const trEnd = trStart + (modes.video_challenge.track.durationSec || els.challengeVideo.duration || 1);
  if (els.challengeVideo.ended || els.challengeVideo.currentTime < trStart || els.challengeVideo.currentTime >= trEnd - 0.2) {
    els.challengeVideo.currentTime = trStart;
  }
  els.challengeVideo.loop = false;
  await els.challengeVideo.play().catch(() => {});
});

els.btnExportOverlayVid.addEventListener("click", async () => {
  if (!activeVideoUrl || !modes.video_challenge.track) {
    showToast("Сначала загрузи видео и сними ритм");
    return;
  }
  stopStudioPreview();
  els.challengeVideo.loop = false;
  els.btnExportOverlayVid.disabled = true;
  try {
    const ext = await studioRenderer.exportOverlayVideo(els.challengeVideo, modes.video_challenge.track, {
      onProgress: (p) => { els.extractStatus.textContent = `Рендер видео с наложенной волной: ${p}%...`; },
    });
    els.extractStatus.textContent = `Готово! Видео с наложенным ритмом (.${ext}) сохранено.`;
    showToast(`Видео (.${ext}) скачано!`);
  } catch (e) {
    showToast("Ошибка экспорта: " + e.message, 3800);
  } finally {
    els.btnExportOverlayVid.disabled = false;
  }
});

els.funscriptFileInput.addEventListener("change", async () => {
  const file = els.funscriptFileInput.files && els.funscriptFileInput.files[0];
  if (!file) return;
  try {
    const track = VideoChallengeMode.parseTrack(JSON.parse(await file.text()), file.name.replace(/\.[^.]+$/, ""));
    tracks = saveChallengeTrack(track);
    modes.video_challenge.setTrack(track);
    renderTrackList();
    els.extractStatus.textContent = `Импортирован трек «${track.name}» (${track.durationSec}с).`;
    showToast("Трек .funscript загружен!");
  } catch (e) { showToast("Ошибка: " + e.message, 3500); }
});

els.trackSel.addEventListener("change", () => {
  const all = [VideoChallengeMode.createDemoTrack(), ...tracks];
  const found = all.find((t) => t.id === els.trackSel.value);
  if (found) modes.video_challenge.setTrack(found);
});

els.btnExportFunscript.addEventListener("click", () => {
  const tr = modes.video_challenge.track;
  if (!tr) return;
  const blob = new Blob([JSON.stringify(VideoChallengeMode.toFunscript(tr))], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `${tr.name.replace(/\s+/g, "_")}.funscript`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
});

// Audit buttons
els.btnRunRemoteAudit.addEventListener("click", async () => {
  try { const res = await mediaAudit.runRemoteAudit(); showToast("Сервер аудита: " + JSON.stringify(res).slice(0, 80), 4000); }
  catch (e) { showToast(e.message, 3500); }
});
els.btnExportAudit.addEventListener("click", () => mediaAudit.exportAuditJson(lastSessionSummary));

// --- Main Loop ---
window.addEventListener("resize", () => waveCanvas.resize());

function tick(nowMs) {
  requestAnimationFrame(tick);

  if (cameraProvider.active) cameraProvider.update(nowMs);

  // Live full-video playback with wave overlay inside Video Studio
  if (previewOverlayActive && els.scrSetup.classList.contains("active")) {
    const curT = els.challengeVideo.currentTime || 0;
    els.vidScrub.value = String(curT);
    els.vidTimeLbl.textContent = `${fmtSec(curT)} / ${fmtSec(els.challengeVideo.duration)}`;
    studioRenderer.drawFrame(els.challengeVideo, modes.video_challenge.track, [], modes.video_challenge.track?.name || "");
    if (els.challengeVideo.ended) stopStudioPreview();
  }

  if (!engine.active) return;

  const frame = fusion.getFrame(nowMs);
  const snapFn = settings.auditEnabled && cameraProvider.active ? () => cameraProvider.captureSnapshotDataUrl() : null;
  const ac = antiCheat.evaluate(frame, frame.dt, nowMs, snapFn);
  const isCheat = !ac.isValid;
  const stepRes = engine.step(frame, ac, nowMs);
  if (!stepRes) return;

  const { target, inZone, accuracyPct } = stepRes;
  lastTargetDepth = target.targetDepth;

  if (typeof target.beatPhase === "number") {
    const beatIdx = Math.floor(engine.elapsedSec * (target.bpm / 60) * 2);
    if (beatIdx !== lastBeatIdx) { lastBeatIdx = beatIdx; audio.metronomeTick(beatIdx % 2 === 0); }
  }

  els.mDepth.textContent = `${Math.round(frame.depthPct)}%`;
  els.mAcc.textContent = `${accuracyPct}%`;
  els.mReps.textContent = `${engine.reps} · ×${engine.combo}`;
  els.mHold.textContent = `${(engine.currentHoldMs / 1000).toFixed(1)}с`;

  els.cueMain.className = "cue-main " + (isCheat ? "cue-bad" : `cue-${target.cueType || "ok"}`);
  els.cueMain.textContent = isCheat ? `✖ ЧИТ: ${ac.reasons[0]}` : target.cue;
  els.cueSub.textContent = target.phaseLabel;

  els.playStage.classList.remove("state-ok", "state-warn", "state-bad");
  els.playStage.classList.add(isCheat ? "state-bad" : (inZone ? "state-ok" : "state-warn"));
  renderLives();

  if (selectedModeId === "video_challenge" && activeVideoUrl) {
    playVideoRenderer.drawFrame(els.challengeVideo, modes.video_challenge.track, [], `Твоя глубина: ${Math.round(frame.depthPct)}%`);
  } else {
    waveCanvas.pushSample(engine.elapsedSec, frame.depthPct, inZone, isCheat);
    waveCanvas.render({ mode: activeMode, nowSec: engine.elapsedSec, currentDepth: frame.depthPct, inZone, isCheat, active: true });
  }
}

applySettings();
updatePtButtons();
renderRecords();
renderTrackList();
requestAnimationFrame(tick);
