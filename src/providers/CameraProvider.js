/**
 * CameraProvider: modular MediaPipe FaceLandmarker + HandLandmarker (every 7th frame)
 * with auto pre-rotation (clamped ±75°), anti-cheat telemetry, and snapshot capture for audit.
 */
const VISION_BUNDLE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs";
const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm";
const FACE_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const HAND_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

function wrap180(deg) {
  return ((deg + 180) % 360 + 360) % 360 - 180;
}

export class CameraProvider {
  constructor({ videoEl, previewCanvasEl }) {
    this.video = videoEl;
    this.previewCanvas = previewCanvasEl;
    this.pctx = previewCanvasEl ? previewCanvasEl.getContext("2d") : null;

    this.rotSize = 448;
    this.rotCanvas = document.createElement("canvas");
    this.rotCanvas.width = this.rotSize;
    this.rotCanvas.height = this.rotSize;
    this.rctx = this.rotCanvas.getContext("2d", { alpha: false });

    this.snapCanvas = document.createElement("canvas");
    this.snapCanvas.width = 240;
    this.snapCanvas.height = 320;
    this.sctx = this.snapCanvas.getContext("2d");

    this.fileset = null;
    this.faceLandmarker = null;
    this.handLandmarker = null;
    this.stream = null;
    this.active = false;
    this.facingMode = "user";

    this.calPoints = [];
    this.faceHRef = 0;
    this.corridorPct = 35;
    this.emaAlpha = 0.35;

    this.frameCounter = 0;
    this.lastVideoTime = -1;
    this.lastInferTs = 0;
    this.activeRotDeg = 0;
    this.smoothDepth = 0;
    this.cachedHand = { detected: 0, inZone: 0 };

    this.latest = {
      active: false,
      faceFound: false,
      depthPct: 0,
      unclampedPct: 0,
      offAxisPct: 0,
      openRatio: 0,
      jawOpen: 0,
      faceHNorm: 0,
      faceScale: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
      handInZone: false,
    };
  }

  async ensureModels() {
    if (this.faceLandmarker) return this.faceLandmarker;
    const mod = await import(VISION_BUNDLE);
    if (!this.fileset) {
      this.fileset = await mod.FilesetResolver.forVisionTasks(WASM_URL);
    }
    for (const del of ["GPU", "CPU"]) {
      try {
        this.faceLandmarker = await mod.FaceLandmarker.createFromOptions(this.fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: del },
          runningMode: "VIDEO",
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
          minFaceDetectionConfidence: 0.4,
          minFacePresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });
        break;
      } catch (_) {}
    }
    for (const del of ["GPU", "CPU"]) {
      try {
        this.handLandmarker = await mod.HandLandmarker.createFromOptions(this.fileset, {
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: del },
          runningMode: "VIDEO",
          numHands: 2,
          minHandDetectionConfidence: 0.4,
          minHandPresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });
        break;
      } catch (_) {}
    }
    return this.faceLandmarker;
  }

  async start(facingMode = "user") {
    this.facingMode = facingMode;
    await this.ensureModels();
    this.stop();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: this.facingMode },
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 60, min: 24 },
      },
    });
    this.video.srcObject = this.stream;
    await new Promise((res) => { this.video.onloadedmetadata = () => res(); });
    await this.video.play();
    if (this.previewCanvas) {
      this.previewCanvas.width = this.video.videoWidth || 480;
      this.previewCanvas.height = this.video.videoHeight || 640;
    }
    this.active = true;
    this.latest.active = true;
  }

  stop() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.active = false;
    this.latest.active = false;
    this.latest.faceFound = false;
  }

  setCalibration(calPoints, faceHRef) {
    this.calPoints = Array.isArray(calPoints) ? calPoints : [];
    this.faceHRef = faceHRef || 0;
  }

  captureFaceRef() {
    if (this.latest.faceHNorm > 0.04) {
      this.faceHRef = Number(this.latest.faceHNorm.toFixed(4));
      return this.faceHRef;
    }
    return 0;
  }

  captureSnapshotDataUrl() {
    if (!this.active || this.video.readyState < 2) return null;
    try {
      this.sctx.drawImage(this.video, 0, 0, this.snapCanvas.width, this.snapCanvas.height);
      return this.snapCanvas.toDataURL("image/jpeg", 0.65);
    } catch (_) {
      return null;
    }
  }

  update(nowMs) {
    if (!this.active || !this.faceLandmarker || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;
    this.frameCounter++;

    const w = this.video.videoWidth;
    const h = this.video.videoHeight;
    const mirrored = this.facingMode === "user";
    const inferTs = Math.max(Math.round(nowMs), this.lastInferTs + 1);
    this.lastInferTs = inferTs;

    // Draw PiP preview
    if (this.pctx) {
      this.pctx.save();
      if (mirrored) {
        this.pctx.translate(w, 0);
        this.pctx.scale(-1, 1);
      }
      this.pctx.drawImage(this.video, 0, 0, w, h);
      this.pctx.restore();
    }

    // Prepare rotated input if needed
    const useRot = Math.abs(this.activeRotDeg) >= 2;
    let rotInfo = null;
    let faceRes;
    if (useRot) {
      const diag = Math.hypot(w, h);
      const scale = this.rotSize / diag;
      const rad = (this.activeRotDeg * Math.PI) / 180;
      const half = this.rotSize / 2;
      this.rctx.setTransform(1, 0, 0, 1, 0, 0);
      this.rctx.fillStyle = "#000";
      this.rctx.fillRect(0, 0, this.rotSize, this.rotSize);
      this.rctx.translate(half, half);
      this.rctx.rotate(rad);
      this.rctx.scale(scale, scale);
      this.rctx.drawImage(this.video, -w / 2, -h / 2, w, h);
      rotInfo = { scale, cos: Math.cos(rad), sin: Math.sin(rad), half };
      faceRes = this.faceLandmarker.detectForVideo(this.rotCanvas, inferTs);
    } else {
      faceRes = this.faceLandmarker.detectForVideo(this.video, inferTs);
    }

    const poly = this._buildPoly(w, h);

    // Hand check every 7th frame
    if (this.handLandmarker && this.frameCounter % 7 === 0) {
      const hRes = this.handLandmarker.detectForVideo(this.video, inferTs);
      let inZone = 0;
      if (hRes.landmarks && hRes.landmarks.length > 0 && poly) {
        for (const hand of hRes.landmarks) {
          for (const ki of [0, 8, 12]) {
            const pt = { x: (mirrored ? 1 - hand[ki].x : hand[ki].x) * w, y: hand[ki].y * h };
            if (this._project(pt, poly).offAxisPct <= this.corridorPct * 1.25) inZone = 1;
          }
        }
      }
      this.cachedHand = { detected: hRes.landmarks ? hRes.landmarks.length : 0, inZone };
    }

    if (faceRes.faceLandmarks && faceRes.faceLandmarks.length > 0) {
      const lms = faceRes.faceLandmarks[0];
      const mapPt = (idx) => {
        const lm = lms[idx];
        if (!rotInfo) return { x: (mirrored ? 1 - lm.x : lm.x) * w, y: lm.y * h };
        const ux = lm.x * this.rotSize - rotInfo.half;
        const uy = lm.y * this.rotSize - rotInfo.half;
        const vx = w / 2 + (ux * rotInfo.cos + uy * rotInfo.sin) / rotInfo.scale;
        const vy = h / 2 + (-ux * rotInfo.sin + uy * rotInfo.cos) / rotInfo.scale;
        return { x: mirrored ? w - vx : vx, y: vy };
      };

      const upper = mapPt(13), lower = mapPt(14), forehead = mapPt(10), chin = mapPt(152);
      const mouth = { x: (upper.x + lower.x) / 2, y: (upper.y + lower.y) / 2 };
      const faceH = Math.max(1, Math.hypot(forehead.x - chin.x, forehead.y - chin.y));
      const openRatio = Math.hypot(upper.x - lower.x, upper.y - lower.y) / faceH;
      const faceHNorm = faceH / h;

      let jawOpen = 0;
      if (faceRes.faceBlendshapes && faceRes.faceBlendshapes[0]) {
        const cat = faceRes.faceBlendshapes[0].categories.find((c) => c.categoryName === "jawOpen");
        if (cat) jawOpen = cat.score;
      }

      let yaw = 0, pitch = 0, roll = 0, seenRoll = 0;
      if (faceRes.facialTransformationMatrixes && faceRes.facialTransformationMatrixes[0]) {
        const m = faceRes.facialTransformationMatrixes[0].data;
        yaw = Math.atan2(-m[8], Math.hypot(m[9], m[10])) * (180 / Math.PI);
        pitch = Math.atan2(m[9], m[10]) * (180 / Math.PI);
        seenRoll = Math.atan2(m[4], m[0]) * (180 / Math.PI);
        roll = wrap180(seenRoll - this.activeRotDeg);
        if (Math.abs(seenRoll) > 8) {
          const targetRot = Math.max(-75, Math.min(75, wrap180(this.activeRotDeg - seenRoll)));
          this.activeRotDeg = Math.max(-75, Math.min(75, this.activeRotDeg + Math.max(-5, Math.min(5, (targetRot - this.activeRotDeg) * 0.2))));
        }
      }

      let depthPct = 0, unclampedPct = 0, offAxisPct = 0;
      if (poly) {
        const pr = this._project(mouth, poly);
        this.smoothDepth = this.emaAlpha * pr.depthPct + (1 - this.emaAlpha) * this.smoothDepth;
        depthPct = this.smoothDepth;
        unclampedPct = pr.unclampedPct;
        offAxisPct = pr.offAxisPct;
      }

      if (this.pctx) {
        this.pctx.fillStyle = "#ef4444";
        this.pctx.beginPath();
        this.pctx.arc(mouth.x, mouth.y, 7, 0, Math.PI * 2);
        this.pctx.fill();
      }

      this.latest = {
        active: true,
        faceFound: true,
        depthPct,
        unclampedPct,
        offAxisPct,
        openRatio,
        jawOpen,
        faceHNorm,
        faceScale: this.faceHRef > 0 ? faceHNorm / this.faceHRef : 0,
        yaw,
        pitch,
        roll,
        handInZone: this.cachedHand.inZone === 1,
      };
    } else {
      this.smoothDepth *= 0.88;
      this.latest.faceFound = false;
      this.latest.depthPct = this.smoothDepth;
      this.latest.handInZone = this.cachedHand.inZone === 1;
    }
  }

  read() {
    return this.latest;
  }

  _buildPoly(w, h) {
    if (!this.calPoints || this.calPoints.length < 2) return null;
    const pts = this.calPoints.map((p) => ({ x: p.x * w, y: p.y * h }));
    const segLens = [], cumLens = [0];
    let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      segLens.push(len);
      totalLen += len;
      cumLens.push(totalLen);
    }
    return totalLen >= 10 ? { pts, segLens, cumLens, totalLen } : null;
  }

  _project(pt, poly) {
    let bestDist = Infinity, bestArc = 0, bestUncl = 0;
    for (let i = 0; i < poly.pts.length - 1; i++) {
      const a = poly.pts[i], b = poly.pts[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y, len = poly.segLens[i];
      if (len < 1) continue;
      const rawU = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / (len * len);
      const u = Math.max(0, Math.min(1, rawU));
      const dist = Math.hypot(pt.x - (a.x + u * dx), pt.y - (a.y + u * dy));
      if (dist < bestDist) {
        bestDist = dist;
        bestArc = poly.cumLens[i] + u * len;
        bestUncl = (i === 0 && rawU < 0) ? rawU * len : ((i === poly.pts.length - 2 && rawU > 1) ? poly.cumLens[i] + rawU * len : bestArc);
      }
    }
    return {
      depthPct: (bestArc / poly.totalLen) * 100,
      unclampedPct: (bestUncl / poly.totalLen) * 100,
      offAxisPct: (bestDist / poly.totalLen) * 100,
    };
  }
}
