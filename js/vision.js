// 瀏覽器端影像處理：逐格抽取球的候選點、用姿勢模型估兩位選手的位置。
(function () {
  const W = 640;

  function seek(video, t) {
    return new Promise(res => {
      const done = () => { video.removeEventListener('seeked', done); clearTimeout(timer); res(); };
      const timer = setTimeout(done, 1500);
      video.addEventListener('seeked', done);
      video.currentTime = t;
    });
  }

  // 只在球桌周圍（含上方空間）找球
  function roiOf(corners, w, h) {
    const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
    const bw = Math.max(...xs) - Math.min(...xs);
    return {
      x0: Math.max(0, Math.floor(Math.min(...xs) - bw * 0.3)),
      x1: Math.min(w, Math.ceil(Math.max(...xs) + bw * 0.3)),
      y0: Math.max(0, Math.floor(Math.min(...ys) - bw * 0.55)),
      y1: Math.min(h, Math.ceil(Math.max(...ys) + bw * 0.12)),
    };
  }

  // 球的特徵：比前後兩格都亮、顏色不飽和或偏橘、小而圓，而且周圍沒有大片移動（排除衣服和手）
  function candidates(prev, cur, next, rw, rh, scale) {
    const n = rw * rh, mov = new Uint8Array(n), mask = new Uint8Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const r = cur[i], g = cur[i + 1], b = cur[i + 2];
      const d1 = Math.abs(r - prev[i]) + Math.abs(g - prev[i + 1]) + Math.abs(b - prev[i + 2]);
      if (d1 <= 45) continue;
      const d2 = Math.abs(r - next[i]) + Math.abs(g - next[i + 1]) + Math.abs(b - next[i + 2]);
      if (d2 <= 45) continue;
      mov[p] = 1;
      const lum = r + g + b;
      if (lum <= 270 || lum - (prev[i] + prev[i + 1] + prev[i + 2]) <= 30 || lum - (next[i] + next[i + 1] + next[i + 2]) <= 30) continue;
      const white = Math.max(r, g, b) - Math.min(r, g, b) < 110;
      const orange = r > 160 && g > 80 && b < 140 && r - b > 80;
      if (white || orange) mask[p] = 1;
    }
    const out = [], stack = [], R = Math.round(14 * scale);
    for (let s = 0; s < n; s++) {
      if (!mask[s]) continue;
      mask[s] = 0; stack.push(s);
      let a = 0, sx = 0, sy = 0, x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
      while (stack.length) {
        const p = stack.pop(), x = p % rw, y = (p / rw) | 0;
        a++; sx += x; sy += y;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          const xx = x + ox, yy = y + oy, q = yy * rw + xx;
          if (xx >= 0 && xx < rw && yy >= 0 && yy < rh && mask[q]) { mask[q] = 0; stack.push(q); }
        }
      }
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (a < 3 || a > 90 * scale * scale || bw > 24 * scale || bh > 18 * scale || a / (bw * bh) < 0.35) continue;
      const cx = sx / a, cy = sy / a;
      let around = 0;
      for (let y = Math.max(0, (cy | 0) - R); y < Math.min(rh, (cy | 0) + R); y++)
        for (let x = Math.max(0, (cx | 0) - R); x < Math.min(rw, (cx | 0) + R); x++) around += mov[y * rw + x];
      if (around > a * 2.5 + 25) continue;
      out.push({ x: cx, y: cy });
    }
    return out.slice(0, 12);
  }

  function sameFrame(a, b) {
    for (let i = 0; i < a.length; i += 388) if (a[i] !== b[i]) return false;
    return true;
  }

  let poser = null;
  async function loadPose() {
    if (poser !== null) return poser;
    try {
      const base = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000));
      poser = await Promise.race([timeout, (async () => {
        const v = await import(base + '/vision_bundle.mjs');
        const files = await v.FilesetResolver.forVisionTasks(base + '/wasm');
        return v.PoseLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task' },
          runningMode: 'IMAGE', numPoses: 4,
        });
      })()]);
    } catch (e) {
      console.warn('姿勢模型載入失敗，略過跑位分析', e);
      poser = false;
    }
    return poser;
  }

  // 左右兩端各裁一塊原始解析度畫面做姿勢辨識（整張縮圖裡人太小，容易漏掉）
  const personCanvas = document.createElement('canvas');
  personCanvas.width = personCanvas.height = 384;
  function players(model, video, scale, pose) {
    const pctx = personCanvas.getContext('2d');
    const vw = video.videoWidth, vh = video.videoHeight;
    const len = model.len / scale, ox = model.origin[0] / scale, oy = model.origin[1] / scale;
    const size = Math.min(vh, Math.round(len * 1.1));
    return [-0.12, 1.12].map(home => {
      const cx = ox + model.axis[0] * len * home, cy = oy + model.axis[1] * len * home;
      const x0 = Math.max(0, Math.min(vw - size, cx - size / 2)), y0 = Math.max(0, Math.min(vh - size, cy - size / 2));
      pctx.drawImage(video, x0, y0, size, size, 0, 0, 384, 384);
      let best = null;
      for (const lm of pose.detect(personCanvas).landmarks || []) {
        const x = (x0 + ((lm[23].x + lm[24].x) / 2) * size) * scale, y = (y0 + ((lm[23].y + lm[24].y) / 2) * size) * scale;
        const s = ((x - model.origin[0]) * model.axis[0] + (y - model.origin[1]) * model.axis[1]) / model.len;
        const dist = Math.abs(s - home);
        if ((home < 0 ? s < 0.2 : s > 0.8) && dist < 0.9 && (!best || dist < best.dist)) best = { x, y, dist };
      }
      return best;
    });
  }

  // 順著影片播放、逐格追蹤（比一格一格跳轉快很多）。onFrame 用來即時顯示偵測過程。
  async function scan(video, corners, onFrame, signal) {
    if (!video.requestVideoFrameCallback) throw new Error('請改用新版 Chrome、Edge 或 Safari');
    const scale = W / video.videoWidth;
    const h = Math.round(video.videoHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const small = corners.map(c => [c[0] * W, c[1] * h]);
    const model = Analysis.tableModel(small);
    if (!model) throw new Error('四個桌角的位置不合理，請重點一次');
    const roi = roiOf(small, W, h);
    const rw = roi.x1 - roi.x0, rh = roi.y1 - roi.y0;
    const pose = await loadPose();

    const frames = [], moves = [];
    let prev = null, cur = null, curT = 0, dt = 1 / 30, lastPose = -1, rate = 1, good = 0, found = 0, lastCount = 0, presented = null;

    const process = t => {
      ctx.drawImage(video, 0, 0, W, h);
      const next = ctx.getImageData(roi.x0, roi.y0, rw, rh).data;
      if (cur && sameFrame(cur, next)) return;
      if (cur && t > curT) dt = Math.max(1 / 120, Math.min(dt, t - curT));
      if (prev) {
        const cands = candidates(prev, cur, next, rw, rh, model.len / 300).map(c => ({ x: c.x + roi.x0, y: c.y + roi.y0 }));
        frames.push({ t: curT, fi: Math.round(curT / dt), cands });
      }
      prev = cur; cur = next; curT = t;
      if (pose && t - lastPose >= 0.5) {
        lastPose = t;
        const p = players(model, video, scale, pose);
        moves.push({ t, p: p.map(q => q && { x: q.x / W, y: q.y / h }) });
      }
      // 每隔一段時間結算已經找到幾個回合
      if (frames.length - lastCount > 150) {
        lastCount = frames.length;
        found = Analysis.buildRallies(Analysis.findFlights(frames, model), model).length;
      }
      const last = frames[frames.length - 1];
      onFrame({ progress: t / video.duration, found, cands: last ? last.cands : [], canvas });
    };

    const wasMuted = video.muted;
    await seek(video, 0);
    video.muted = true;
    video.playbackRate = rate;
    await new Promise((resolve, reject) => {
      let finished = false;
      const end = err => {
        if (finished) return;
        finished = true;
        video.removeEventListener('ended', onEnd);
        signal.removeEventListener('abort', onEnd);
        err ? reject(err) : resolve();
      };
      const onEnd = () => end();
      video.addEventListener('ended', onEnd);
      signal.addEventListener('abort', onEnd);
      const tick = (_, meta) => {
        if (finished) return;
        // 依掉格情況自動調整播放速度
        if (presented != null) {
          if (meta.presentedFrames - presented > 1) { rate = Math.max(0.25, rate * 0.85); good = 0; }
          else if (++good > 40) { rate = Math.min(3, rate * 1.15); good = 0; }
          video.playbackRate = rate;
        }
        presented = meta.presentedFrames;
        try { process(meta.mediaTime); } catch (e) { return end(e); }
        video.requestVideoFrameCallback(tick);
      };
      video.requestVideoFrameCallback(tick);
      video.play().catch(end);
    });
    video.pause();
    video.muted = wasMuted;
    video.playbackRate = 1;
    if (signal.aborted) return null;

    const rallies = Analysis.buildRallies(Analysis.findFlights(frames, model), model);
    for (const r of rallies) {
      r.path = r.path.map(p => ({ t: p.t, x: p.x / W, y: p.y / h }));
      r.moves = moves.filter(m => m.t >= r.start - 0.5 && m.t <= r.end + 0.5);
      // 移動距離：以球桌在畫面中的長度 274cm 當比例尺（近似值）
      r.distance = [0, 1].map(side => {
        let d = 0, last = null;
        for (const m of r.moves) {
          const q = m.p[side];
          if (!q) continue;
          const pt = [q.x * W, q.y * h];
          if (last) {
            const step = (Math.hypot(pt[0] - last[0], pt[1] - last[1]) / model.len) * 2.74;
            if (step > 0.08 && step < 2) d += step;
          }
          last = pt;
        }
        return pose ? d : null;
      });
    }
    return rallies;
  }

  // 第二階段：回到每一分的發球瞬間，追持拍手腕的揮動方向，再配合落桌後球速推估旋轉
  async function analyzeSpin(video, rallies, corners, onProgress, signal) {
    const vw = video.videoWidth, vh = video.videoHeight;
    const px = corners.map(c => [c[0] * vw, c[1] * vh]);
    const model = Analysis.tableModel(px);
    const pose = await loadPose();
    const size = Math.round(model.len * 0.9);
    const crop = document.createElement('canvas');
    crop.width = crop.height = 512;
    const cctx = crop.getContext('2d');
    for (let i = 0; i < rallies.length; i++) {
      if (signal && signal.aborted) return;
      const r = rallies[i], serve = r.shots[0];
      const path = r.path.map(p => ({ t: p.t, x: p.x * vw, y: p.y * vh }));
      const kick = serve.land ? Analysis.bounceKick(path, serve.land.t, model) : null;
      let swing = null;
      const start = path.find(p => p.t >= serve.t - 0.001);
      if (pose && start && serve.side != null) {
        const toward = serve.side === 0 ? 1 : -1; // 球往哪邊飛
        const x0 = Math.max(0, Math.min(vw - size, start.x - model.axis[0] * toward * size * 0.2 - size / 2));
        const y0 = Math.max(0, Math.min(vh - size, start.y - size * 0.45));
        const hands = { 15: [], 16: [] };
        // 軌跡起點約在觸球後 0.04–0.08 秒；取觸球前後、不含收拍
        for (const dt of [-0.16, -0.12, -0.08, -0.04]) {
          await seek(video, Math.max(0, serve.t + dt));
          cctx.drawImage(video, x0, y0, size, size, 0, 0, 512, 512);
          const lm = pose.detect(crop).landmarks[0];
          for (const k of [15, 16]) if (lm && lm[k].visibility > 0.5) hands[k].push({ x: lm[k].x * size, y: lm[k].y * size });
        }
        // 移動較多的那隻手是持拍手
        const moved = [15, 16].map(k => {
          const h = hands[k];
          if (h.length < 2) return null;
          const dx = h[h.length - 1].x - h[0].x, dy = h[h.length - 1].y - h[0].y;
          return { dx, dy, d: Math.hypot(dx, dy) };
        }).filter(Boolean).sort((a, b) => b.d - a.d)[0];
        if (moved && moved.d > model.len * 0.04) swing = (Math.atan2(-moved.dy, Math.abs(moved.dx)) * 180) / Math.PI;
      }
      const est = Analysis.estimateSpin(swing, kick);
      r.spinAuto = est && { ...est, swing, kick };
      if (onProgress) onProgress((i + 1) / rallies.length);
    }
  }

  // 多個時間點做逐像素中位數合成：走動的選手會消失，只剩球桌等固定物，再找桌角
  async function autoCorners(video) {
    const w = W, h = Math.round((video.videoHeight * W) / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const frames = [];
    for (let i = 0; i < 9; i++) {
      await seek(video, video.duration * (0.06 + i * 0.11));
      ctx.drawImage(video, 0, 0, w, h);
      frames.push(ctx.getImageData(0, 0, w, h).data);
    }
    const img = new Uint8ClampedArray(w * h * 4), v = new Array(frames.length);
    for (let i = 0; i < img.length; i++) {
      for (let k = 0; k < frames.length; k++) v[k] = frames[k][i];
      v.sort((a, b) => a - b);
      img[i] = v[v.length >> 1];
    }
    const c = Analysis.findTable(img, w, h);
    return c && c.map(p => [p[0] / w, p[1] / h]);
  }

  window.Vision = { scan, seek, analyzeSpin, autoCorners };
})();
