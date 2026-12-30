(function () {
  const $ = id => document.getElementById(id);
  const stage = $('stage'), ctx = stage.getContext('2d'), video = $('video');
  const { C } = Overlay;
  let W = stage.width, H = stage.height;
  const sim = Sim.create($('sim'));

  const S = {
    mode: 'idle', // idle | calibrate | scan | play
    sample: false, cam: null, recon: [], rallies: [], computed: [], corners: [],
    clock: 0, duration: 0, playing: false, rate: 1, hud: true, view: null, scanView: null, abort: null, lastIdx: -2,
  };

  const names = () => ({ A: $('nameA').value.trim() || '選手 A', B: $('nameB').value.trim() || '選手 B' });
  const opts = () => ({ firstServer: $('firstServer').value, bestOf: +$('bestOf').value });
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const fmt = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg; el.classList.add('on');
    clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 3200);
  }

  // ---------- 推算整場 ----------
  // 第 k 拍是誰打的：影像看得出球往哪飛就用影像，否則照單打輪流
  function whoHit(r, server, aOnLeftEnd, k) {
    const side = r.shots[k].side;
    if (side == null) return Match.hitterOf(server, k);
    return (side === 0) === aOnLeftEnd ? 'A' : 'B';
  }

  function recompute() {
    const list = [], out = [];
    for (const r of S.rallies) {
      const before = Match.replay([...list, { winner: null }], opts()).states[list.length].before;
      const aOnLeftEnd = $('swap').checked ? before.aOnLeftEnd : true;
      const server = whoHit(r, before.server, aOnLeftEnd, 0);
      const hitters = r.shots.map((_, k) => whoHit(r, server, aOnLeftEnd, k));
      const sug = Analysis.judge(r, hitters[hitters.length - 1], aOnLeftEnd);
      const winner = r.winner || sug.winner;
      list.push({ winner });
      const serve = Analysis.serveInfo(r, server, aOnLeftEnd);
      const overridden = r.winner && r.winner !== sug.winner;
      out.push({ winner, serve, server, hitters, aOnLeftEnd, confirmed: !!r.winner, reason: overridden ? '人工改判' : sug.reason });
    }
    const rep = Match.replay(list, opts());
    out.forEach((o, i) => {
      Object.assign(o, rep.states[i]);
      o.before = { ...o.before, server: o.server, aOnLeftEnd: o.aOnLeftEnd };
    });
    if (S.sample) localStorage.setItem('spinlab-edits', JSON.stringify(S.rallies.map(r => [r.start, r.winner || null, r.spin])));
    S.computed = out;
    S.history = rep.history;
    S.final = rep.final;
    renderDashboard();
  }

  const hitter = (i, k) => S.computed[i].hitters[k] || Match.hitterOf(S.computed[i].server, k);
  const spinOf = r => (r.spin !== '未標記' ? r.spin : r.spinAuto && r.spinAuto.label !== '無法判定' ? r.spinAuto.label + '(推估)' : '旋轉不明');
  const isAttack = t => t === '扣殺' || t === '拉球' || t === '快攻' || t === '挑打';

  function serveLabel(i) {
    const r = S.rallies[i], s = S.computed[i].serve;
    const spin = r.spin !== '未標記' ? r.spin : s.guess ? s.guess + '(推估)' : '';
    const parts = [spin, s.length, s.lane].filter(Boolean);
    return parts.length ? parts.join(' · ') : '旋轉待標記';
  }

  function note(i) {
    const c = S.computed[i], r = S.rallies[i], n = names(), k = r.shots.length;
    const last = r.shots[k - 1];
    const first = `${n[c.server]} ${serveLabel(i) === '旋轉待標記' ? '發球' : '發' + serveLabel(i)}`;
    return `${first}，${k <= 1 ? '一板定勝負' : `第 ${k} 板${last.type}結束回合`}`;
  }

  function tip(i) {
    const r = S.rallies[i], s = S.computed[i].serve, k = r.shots.length;
    if (k >= 7) return '多拍相持：看誰先變線、搶到主動進攻';
    if (k <= 1) return '發球直接得分：注意觸球瞬間的手腕與拍面';
    if (r.shots.some(x => x.type === '扣殺')) return '扣殺球：看擊球點高度和擊球後回位速度';
    if (s.length === '短球') return '短發球：看接發方選擇擺短還是挑打';
    if (s.length === '長球') return '長發球：看接發第一板能否直接上手';
    if (s.length === '半出台') return '半出台球：敢不敢出手搶拉是關鍵';
    return '注意發球後第三板的站位與銜接';
  }

  // ---------- 某一時間點的畫面資料 ----------
  function viewAt(t) {
    let i = -1;
    while (i + 1 < S.rallies.length && S.rallies[i + 1].start - 0.35 <= t) i++;
    const n = names();
    if (i < 0) {
      return { idx: -1, names: n, game: 1, ga: 0, gb: 0, a: 0, b: 0, server: opts().firstServer, aOnLeftEnd: true, rallyNo: 0, shotCount: 0, elapsed: 0, lands: [], distance: { A: null, B: null }, attacks: { A: 0, B: 0 }, shots: [], serveLabel: '等待發球', tip: '準備開始', clock: t };
    }
    const r = S.rallies[i], c = S.computed[i];
    const over = t >= r.end + 0.35;
    const score = over ? c.after : c.before;
    const shots = r.shots.map((s, k) => ({ ...s, n: k + 1, who: hitter(i, k) })).filter(s => s.t <= t + 0.02);
    const frac = Math.max(0, Math.min(1, (t - r.start) / Math.max(0.1, r.end - r.start)));
    const sideOf = p => ((p === 'A') === c.before.aOnLeftEnd ? 0 : 1);
    const dist = p => (r.distance && r.distance[sideOf(p)] != null ? r.distance[sideOf(p)] * frac : null);
    const v = {
      idx: i, names: n, game: score.game, ga: score.ga, gb: score.gb, a: score.a, b: score.b,
      server: c.before.server, aOnLeftEnd: c.before.aOnLeftEnd,
      rallyNo: i + 1, shotCount: shots.length, elapsed: Math.max(0, Math.min(t, r.end) - r.start),
      shots, clock: t,
      lands: shots.filter(s => s.land && s.land.t <= t).map(s => ({ ...s.land, who: s.who })),
      distance: { A: dist('A'), B: dist('B') },
      attacks: { A: shots.filter(s => s.who === 'A' && isAttack(s.type)).length, B: shots.filter(s => s.who === 'B' && isAttack(s.type)).length },
      serveLabel: serveLabel(i), serveSpeed: c.serve.speed, serveTag: c.serve.length || '發球', tip: tip(i),
    };
    const lastIdx = over ? i : i - 1;
    if (lastIdx >= 0) {
      const lc = S.computed[lastIdx];
      v.last = { winner: lc.winner, reason: lc.reason, confirmed: lc.confirmed, note: note(lastIdx) };
    }
    if (over) {
      const age = t - r.end - 0.35;
      v.pop = { who: c.winner, age };
      if (age < 1.6) {
        v.banner = c.gameWon
          ? { who: c.gameWon, title: `${n[c.gameWon]} 拿下第 ${c.before.game} 局！`, sub: `${c.after.a || S.history[c.after.ga + c.after.gb - 1]?.a} : ${c.after.b || S.history[c.after.ga + c.after.gb - 1]?.b}`, age }
          : { who: c.winner, title: `${n[c.winner]} 得分`, sub: `${c.reason} · 本回合 ${r.shots.length} 拍`, age };
      }
    } else if (shots.length && r.path) {
      const s = shots[shots.length - 1];
      const trail = r.path.filter(p => p.t <= t && p.t >= Math.max(s.t - 0.05, t - 0.45));
      if (trail.length && t - trail[trail.length - 1].t < 0.2) { v.trail = trail; v.trailWho = s.who; }
      v.ripples = shots.filter(x => x.land && t - x.land.t >= 0 && t - x.land.t < 0.5).map(x => {
        const p = r.path.reduce((a, b) => (Math.abs(b.t - x.land.t) < Math.abs(a.t - x.land.t) ? b : a));
        return { x: p.x, y: p.y, who: x.who, age: t - x.land.t };
      });
    }
    return v;
  }

  // ---------- 3D ----------
  function buildScene() {
    const vw = video.videoWidth, vh = video.videoHeight;
    S.cam = Scene.camera(S.corners.map(c => [c[0] * vw, c[1] * vh]), vw, vh);
  }
  const reconCache = new WeakMap();
  function reconOf(r) {
    let c = reconCache.get(r);
    if (!c) {
      const pts = Scene.reconstruct(r, S.cam, video.videoWidth, video.videoHeight);
      c = { pts, net: Scene.netClearance(pts) };
      reconCache.set(r, c);
    }
    return c;
  }
  // 選手位置：影像上的髖部點射到「離地約 95cm」的水平面
  function playerAt(r, side, t) {
    let best = null;
    for (const m of r.moves || []) if (m.p[side] && (!best || Math.abs(m.t - t) < Math.abs(best.t - t))) best = m;
    if (!best) return { u: side ? Scene.L + 60 : -60, v: Scene.W / 2 };
    const d = S.cam.ray(best.p[side].x * video.videoWidth, best.p[side].y * video.videoHeight);
    const k = (-19 - S.cam.C[2]) / d[2];
    return k > 0 ? { u: S.cam.C[0] + d[0] * k, v: S.cam.C[1] + d[1] * k } : { u: side ? Scene.L + 60 : -60, v: Scene.W / 2 };
  }

  function simState(v) {
    const t = v.clock, n = v.names;
    const r = S.rallies[Math.max(0, v.idx)];
    const state = { ball: null, trail: [], history: [], lands: [], who: 'A', players: [] };
    if (!r) return state;
    state.players = ['A', 'B'].map(p => {
      const side = (p === 'A') === v.aOnLeftEnd ? 0 : 1;
      return { ...playerAt(r, side, t), name: n[p], who: p };
    });
    if (v.idx < 0) return state;
    const rc = reconOf(r);
    v.shots.forEach((s, i) => {
      const pts = rc.pts.filter(p => p.shot === i && p.t <= t);
      if (i < v.shots.length - 1) state.history.push({ pts, who: s.who });
      if (s.land && s.land.t <= t) state.lands.push({ u: s.land.u, v: s.land.v, who: s.who, n: s.n, age: t - s.land.t });
    });
    const now = rc.pts.filter(p => p.t <= t && p.t > t - 0.45);
    const last = now[now.length - 1];
    if (last && t - last.t < 0.2) {
      const next = rc.pts.find(p => p.t > t && p.shot === last.shot);
      const q = next && next.t - last.t < 0.2 ? (t - last.t) / (next.t - last.t) : 0;
      state.ball = q ? { u: last.u + (next.u - last.u) * q, v: last.v + (next.v - last.v) * q, z: last.z + (next.z - last.z) * q } : last;
      state.trail = [...now, state.ball];
      state.who = v.shots[last.shot] ? v.shots[last.shot].who : 'A';
    }
    return state;
  }

  // ---------- 繪圖 ----------
  function drawCorners() {
    W = stage.width; H = stage.height;
    const pts = S.corners.map(([x, y]) => [x * W, y * H]);
    ctx.strokeStyle = C.A; ctx.lineWidth = 2;
    ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    if (pts.length === 4) { ctx.closePath(); ctx.fillStyle = 'rgba(233,179,95,.14)'; ctx.fill(); }
    ctx.stroke();
    if (S.mode === 'calibrate' && pts.length < 4) {
      const hint = `請直接點畫面：第 ${pts.length + 1} 個桌角（${['左端遠側', '右端遠側', '右端近側', '左端近側'][pts.length]}）`;
      ctx.font = `600 ${Math.round(W / 40)}px ${Overlay.FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(hint).width + 40;
      ctx.fillStyle = 'rgba(10,11,13,.85)'; ctx.fillRect((W - tw) / 2, 18, tw, W / 20);
      ctx.fillStyle = '#f1efe9'; ctx.fillText(hint, W / 2, 18 + W / 40);
    }
    pts.forEach((p, i) => {
      ctx.beginPath(); ctx.arc(p[0], p[1], 11, 0, 7); ctx.fillStyle = C.A; ctx.fill();
      ctx.fillStyle = '#0a0b0d'; ctx.font = '700 13px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(i + 1, p[0], p[1]);
    });
  }

  function drawScan() {
    const s = S.scanView;
    ctx.clearRect(0, 0, W, H);
    if (s) {
      ctx.strokeStyle = C.A; ctx.lineWidth = 1.5;
      for (const c of s.cands) ctx.strokeRect((c.x / s.canvas.width) * W - 11, (c.y / s.canvas.height) * H - 11, 22, 22);
    }
    drawCorners();
  }

  // 本回合球高曲線（虛線是網高）
  function drawProfile(v) {
    const c = $('profile'), g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    const r = S.rallies[v.idx];
    if (!r) return;
    const rc = reconOf(r), from = r.start, to = Math.max(r.end, from + 1);
    const max = 90;
    const X = t => 8 + ((t - from) / (to - from)) * (c.width - 16), Y = z => c.height - 18 - (Math.max(0, Math.min(max, z)) / max) * (c.height - 30);
    g.strokeStyle = 'rgba(241,239,233,.12)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(8, Y(0)); g.lineTo(c.width - 8, Y(0)); g.stroke();
    g.setLineDash([4, 5]); g.beginPath(); g.moveTo(8, Y(Scene.L ? 15.25 : 0)); g.lineTo(c.width - 8, Y(15.25)); g.stroke(); g.setLineDash([]);
    r.shots.forEach((s, i) => {
      const who = hitter(v.idx, i), pts = rc.pts.filter(p => p.shot === i);
      for (const [limit, alpha] of [[Infinity, 0.22], [v.clock, 1]]) {
        g.globalAlpha = alpha; g.strokeStyle = C[who]; g.lineWidth = 2; g.beginPath();
        pts.filter(p => p.t <= limit).forEach((p, k) => (k ? g.lineTo(X(p.t), Y(p.z)) : g.moveTo(X(p.t), Y(p.z))));
        g.stroke();
      }
      g.globalAlpha = 1; g.fillStyle = 'rgba(241,239,233,.45)'; g.font = `11px ${Overlay.FONT}`; g.textAlign = 'left';
      g.fillText(String(i + 1), X(s.t), c.height - 4);
    });
    if (v.clock >= from && v.clock <= to) { g.strokeStyle = '#f1efe9'; g.beginPath(); g.moveTo(X(v.clock), 8); g.lineTo(X(v.clock), c.height - 18); g.stroke(); }
  }

  function updateReadout(v) {
    const r = S.rallies[v.idx], c = S.computed[v.idx];
    const last = v.shots[v.shots.length - 1];
    const net = r && last ? reconOf(r).net[last.n - 1] : null;
    $('mRally').textContent = v.idx < 0 ? '—' : `${v.idx + 1}`;
    $('mShots').textContent = v.shotCount;
    $('mSpeed').textContent = last && last.speed ? last.speed.toFixed(0) : '—';
    $('mNet').textContent = net == null ? '—' : net.toFixed(0);
    $('mType').textContent = last ? last.type : '—';
    $('mServe').textContent = v.idx < 0 ? '等待發球' : v.serveLabel;
    const a = r && r.spinAuto;
    $('mWhy').textContent = !r ? '' : r.spin !== '未標記' ? '人工標記' : a ? `信心${a.conf}${a.swing == null ? '' : `・揮拍 ${a.swing > 0 ? '+' : ''}${a.swing.toFixed(0)}°`}${a.kick == null ? '' : `・速比 ${a.kick.toFixed(2)}`}` : '';
    $('mResult').textContent = c && v.clock > r.end + 0.35 ? `${v.names[c.winner]} 得分・${c.reason}${c.confirmed ? '' : '（系統推估）'}` : '進行中';
    $('shotStrip').innerHTML = v.shots.map(s => `<li class="${s.who}"><small>${s.n}</small><b>${s.type}</b><span>${s.speed ? s.speed.toFixed(0) + ' km/h' : ''}</span></li>`).join('');
  }

  function frame() {
    if (S.mode === 'play') {
      S.clock = video.currentTime;
      const v = viewAt(S.clock);
      S.view = v;
      ctx.clearRect(0, 0, W, H);
      if (S.hud) Overlay.draw(ctx, v);
      sim.render(simState(v));
      drawProfile(v);
      $('playhead').style.left = (S.clock / S.duration) * 100 + '%';
      $('time').textContent = `${fmt(S.clock)} / ${fmt(S.duration)}`;
      const key = `${v.idx}|${v.shotCount}|${v.a}|${v.b}|${v.ga}|${v.gb}|${S.rallies[v.idx] && v.clock > S.rallies[v.idx].end + 0.35}`;
      if (key !== S.lastIdx) { S.lastIdx = key; syncLive(v); updateReadout(v); }
      if (recorder) composite(v);
    } else if (S.mode === 'calibrate') { ctx.clearRect(0, 0, W, H); drawCorners(); }
    else if (S.mode === 'scan') drawScan();
    requestAnimationFrame(frame);
  }

  function syncLive(v) {
    $('liveA').textContent = v.a; $('liveB').textContent = v.b;
    $('liveGames').textContent = `局數 ${v.ga} – ${v.gb}`;
    $('sideA').classList.toggle('serving', v.server === 'A');
    $('sideB').classList.toggle('serving', v.server === 'B');
    document.querySelectorAll('#rallyBody tr').forEach((tr, i) => tr.classList.toggle('now', i === v.idx));
    document.querySelectorAll('#timeline button').forEach((b, i) => b.classList.toggle('now', i === v.idx));
  }

  function renderTimeline() {
    $('timeline').innerHTML = S.rallies.map((r, i) =>
      `<button class="${S.computed[i].winner}" data-i="${i}" style="left:${(r.start / S.duration) * 100}%;width:${Math.max(0.5, ((r.end - r.start) / S.duration) * 100)}%;height:${Math.min(100, 30 + r.shots.length * 10)}%" title="第 ${i + 1} 回合・${r.shots.length} 拍"></button>`).join('');
  }

  // ---------- 播放控制 ----------
  function setPlaying(p) {
    p && !document.body.classList.contains('cover') ? video.play().catch(() => {}) : video.pause();
  }
  function seekTo(t) {
    S.lastIdx = null;
    video.currentTime = Math.max(0, Math.min(S.duration, t));
    S.clock = video.currentTime;
  }
  const curIdx = () => viewAt(S.clock).idx;
  function jump(d) {
    const i = Math.max(0, Math.min(S.rallies.length - 1, curIdx() + d));
    if (S.rallies[i]) seekTo(S.rallies[i].start - 0.3);
  }
  function setWinner(i, who) {
    if (!S.rallies[i]) return;
    S.rallies[i].winner = who;
    recompute(); S.lastIdx = null;
    toast(`第 ${i + 1} 回合 → ${names()[who]} 得分`);
  }

  // ---------- 載入與分析 ----------
  video.addEventListener('loadedmetadata', () => {
    stage.width = 1280; stage.height = Math.round((1280 * video.videoHeight) / video.videoWidth);
    $('screen').style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  });

  function show(mode) {
    S.mode = mode;
    document.body.dataset.mode = mode;
  }

  function enterPlay(at) {
    S.scanView = null;
    show('play');
    buildScene();
    recompute();
    $('results').hidden = false;
    seekTo(at || 0);
    setPlaying(true);
  }

  function reset() {
    S.abort?.abort();
    setPlaying(false);
    Object.assign(S, { sample: false, rallies: [], computed: [], corners: [], scanView: null, clock: 0, lastIdx: null });
    $('results').hidden = true;
  }

  const loaded = () => new Promise((res, rej) => { video.onloadeddata = res; video.onerror = rej; });

  // 首頁直接放實拍影片與預先分析好的資料
  async function loadSample() {
    try {
      const d = await (await fetch('assets/sample.json')).json();
      const ready = loaded();
      video.src = d.video;
      await ready;
      reset();
      S.sample = true; S.rallies = d.rallies; S.corners = d.corners; S.duration = video.duration;
      $('nameA').value = d.names.A; $('nameB').value = d.names.B; $('swap').checked = d.swap; labels();
      let edits = [];
      try { edits = JSON.parse(localStorage.getItem('spinlab-edits')) || []; } catch (e) { /* 壞掉就忽略 */ }
      for (const [start, winner, spin] of edits) {
        const r = S.rallies.find(x => x.start === start);
        if (r) { if (winner) r.winner = winner; r.spin = spin; }
      }
      // 從一個拍數較多的回合開始，一打開就看得到模擬
      const demo = S.rallies.find(r => r.shots.length >= 5) || S.rallies[0];
      enterPlay(demo.start - 0.3);
    } catch (e) {
      console.warn('沒有範例資料', e);
      show('idle');
    }
  }

  async function loadFile(file) {
    if (!file) return;
    if (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm)$/i.test(file.name)) return toast('請選影片檔（mp4 / mov / webm）');
    reset();
    $('nameA').value = '選手 A'; $('nameB').value = '選手 B'; $('swap').checked = true; labels();
    if (video.src.startsWith('blob:')) URL.revokeObjectURL(video.src);
    const ready = loaded();
    video.src = URL.createObjectURL(file);
    try {
      await ready;
    } catch (e) {
      show('idle');
      return toast('瀏覽器打不開這支影片。iPhone 的 HEVC 請轉成 H.264 MP4');
    }
    S.duration = video.duration;
    show('calibrate');
    $('calibInfo').textContent = '';
    updateCalib();
    await detectCorners();
  }

  async function detectCorners() {
    S.corners = []; S.detecting = true; updateCalib();
    $('calibInfo').textContent = '正在自動尋找球桌…';
    const url = video.src;
    const found = await Vision.autoCorners(video);
    if (video.src !== url || S.mode !== 'calibrate') return;
    S.detecting = false;
    await Vision.seek(video, Math.min(1, S.duration / 2));
    // 使用者已經自己開始點就不要蓋掉
    if (found && !S.corners.length) S.corners = found;
    $('calibInfo').textContent = found ? '已自動標出桌角。框線貼合球桌就按「開始分析」，不準就按「自己點」。' : '找不到球桌，請在影像上依序點四個桌角。';
    updateCalib();
  }

  function updateCalib() {
    const steps = ['左端・遠側角', '右端・遠側角', '右端・近側角', '左端・近側角'];
    $('calibStep').textContent = S.corners.length < 4 ? `點第 ${S.corners.length + 1} 個桌角：${steps[S.corners.length]}` : '桌角完成，可以開始分析';
    $('runBtn').textContent = S.corners.length < 4 ? `開始分析（桌角 ${S.corners.length}/4）` : '開始分析';
    $('runBtn').classList.toggle('waiting', S.corners.length < 4);
    document.querySelectorAll('#diagram circle').forEach((el, i) => {
      el.classList.toggle('done', i < S.corners.length);
      el.classList.toggle('next', i === S.corners.length);
    });
  }

  async function runFull() {
    if (S.corners.length < 4) {
      $('screen').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast(`請先在影片畫面上點桌角，還差 ${4 - S.corners.length} 個`);
    }
    video.pause();
    S.abort = new AbortController();
    const signal = S.abort.signal;
    show('scan');
    $('bar').style.width = '0%'; $('scanText').textContent = '載入姿勢模型…';
    try {
      const out = await Vision.scan(video, S.corners, s => {
        S.scanView = s;
        $('bar').style.width = (s.progress * 100).toFixed(1) + '%';
        $('scanText').textContent = `追蹤球與選手… ${(s.progress * 100).toFixed(0)}%　已找到 ${s.found} 個回合（請讓此分頁保持在前景）`;
      }, signal);
      if (!out) return;
      $('bar').style.width = '0%';
      await Vision.analyzeSpin(video, out, S.corners, p => {
        S.scanView = null;
        $('bar').style.width = (p * 100).toFixed(1) + '%';
        $('scanText').textContent = `分析發球旋轉… ${(p * 100).toFixed(0)}%`;
      }, signal);
      if (signal.aborted) return;
      S.rallies = out;
    } catch (e) {
      console.error(e);
      toast('畫面分析發生錯誤：' + e.message);
      show('calibrate'); return;
    }
    if (!S.rallies.length) { toast('找不到回合。請確認桌角、畫面中球是否清楚'); show('calibrate'); return; }
    enterPlay();
  }

  // ---------- 儀表板 ----------
  // 推估依據要看得到，使用者才知道能信多少
  function spinNote(r) {
    const a = r.spinAuto;
    if (!a) return '';
    const why = [a.swing == null ? '' : `揮拍 ${a.swing > 0 ? '+' : ''}${a.swing.toFixed(0)}°`, a.kick == null ? '' : `落桌速比 ${a.kick.toFixed(2)}`].filter(Boolean).join('、');
    return `推估${a.label}（信心${a.conf}）<br>${why}`;
  }

  function renderDashboard() {
    const n = names(), R = S.rallies, K = S.computed;
    if (!R.length) { $('rallyBody').innerHTML = ''; return; }
    const counts = R.map(r => r.shots.length);
    const rate = p => {
      const mine = K.filter(k => k.server === p);
      return mine.length ? Math.round((mine.filter(k => k.winner === p).length / mine.length) * 100) : 0;
    };
    const unsure = K.filter(k => !k.confirmed).length;
    const speeds = R.flatMap(r => r.shots.map(s => s.speed || 0));
    const top = Math.max(0, ...speeds);
    const tiles = [
      ['總回合', R.length, unsure ? `${unsure} 分待確認` : '全部已確認'],
      ['平均拍數', (counts.reduce((a, b) => a + b, 0) / R.length).toFixed(1), `最長 ${Math.max(...counts)} 拍`],
      ['最快球速', top ? top.toFixed(0) : '—', 'km/h（估計）'],
      [`${esc(n.A)} 發球得分率`, rate('A') + '%', '自己發球時'],
      [`${esc(n.B)} 發球得分率`, rate('B') + '%', '自己發球時'],
    ];
    $('tiles').innerHTML = tiles.map(([a, b, c]) => `<div class="tile"><span>${a}</span><b>${b}</b><small>${c}</small></div>`).join('');

    drawFlow(); drawHeat(); renderTimeline();

    // 發球球種
    const bucket = {};
    K.forEach((k, i) => {
      const key = [spinOf(R[i]), k.serve.length || '長度未知'].join(' · ');
      bucket[key] = bucket[key] || { n: 0, win: 0, A: 0, B: 0 };
      bucket[key].n++; bucket[key][k.server]++;
      if (k.winner === k.server) bucket[key].win++;
    });
    const max = Math.max(...Object.values(bucket).map(b => b.n));
    $('serves').innerHTML = Object.entries(bucket).sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([key, b]) =>
      `<div class="row"><span>${esc(key)}</span><i><u style="width:${(b.A / max) * 100}%"></u><u class="b" style="width:${(b.B / max) * 100}%"></u></i><em>${b.n} 次・得分 ${Math.round((b.win / b.n) * 100)}%</em></div>`).join('');

    // 擊球球種
    const types = {};
    R.forEach((r, i) => r.shots.forEach((s, j) => {
      if (!j) return;
      types[s.type] = types[s.type] || { A: 0, B: 0 };
      types[s.type][hitter(i, j)]++;
    }));
    const tmax = Math.max(1, ...Object.values(types).map(t => t.A + t.B));
    $('strokes').innerHTML = Object.entries(types).sort((a, b) => b[1].A + b[1].B - a[1].A - a[1].B).map(([key, t]) =>
      `<div class="row"><span>${key}</span><i><u style="width:${(t.A / tmax) * 100}%"></u><u class="b" style="width:${(t.B / tmax) * 100}%"></u></i><em>${t.A} / ${t.B}</em></div>`).join('') || '<p class="muted">沒有對打資料</p>';

    $('advice').innerHTML = [...(unsure ? [`<b>注意：</b>還有 ${unsure} 分得分者未確認，下列勝負相關結論只供參考。`] : []), ...advice()].map(a => `<li>${a}</li>`).join('');

    const sel = (cls, list, v, i) => `<select class="${cls}" data-i="${i}">${list.map(x => `<option ${x === v ? 'selected' : ''}>${x}</option>`).join('')}</select>`;
    $('rallyBody').innerHTML = R.map((r, i) => {
      const k = K[i];
      return `<tr data-i="${i}">
        <td><button class="link go" data-i="${i}">${i + 1}・${fmt(r.start)}</button></td>
        <td><span class="dot ${k.server}"></span>${esc(n[k.server])}</td>
        <td>${sel('spin', Analysis.SPINS, r.spin, i)}<small>${[k.serve.length, k.serve.lane].filter(Boolean).join('・')}</small><small>${spinNote(r)}</small></td>
        <td class="nowrap"><button class="mini dec" data-i="${i}">−</button> ${r.shots.length} <button class="mini inc" data-i="${i}">＋</button></td>
        <td class="shots">${r.shots.slice(1).map((s, j) => `<button class="chip ${hitter(i, j + 1)}" data-i="${i}" data-j="${j + 1}">${s.type}</button>`).join('') || '—'}</td>
        <td class="nowrap"><button class="win A ${k.winner === 'A' ? 'on' : ''}" data-i="${i}" data-w="A">${esc(n.A)}</button><button class="win B ${k.winner === 'B' ? 'on' : ''}" data-i="${i}" data-w="B">${esc(n.B)}</button></td>
        <td>${k.reason}${k.confirmed ? '' : '<small class="warn">待確認</small>'}</td>
        <td>${k.after.gb === k.before.gb && k.after.ga === k.before.ga ? `${k.after.a}:${k.after.b}` : '局末'}</td>
        <td><button class="mini del" data-i="${i}" title="刪除此回合">✕</button></td></tr>`;
    }).join('');
    $('scoreline').textContent = `局數 ${S.final.ga} - ${S.final.gb}　${S.history.map(g => `${g.a}:${g.b}`).join('　')}`;
  }

  function advice() {
    const n = names(), R = S.rallies, K = S.computed, out = [];
    for (const p of ['A', 'B']) {
      const served = K.map((k, i) => ({ k, i })).filter(x => x.k.server === p);
      const by = {};
      served.forEach(({ k, i }) => {
        const key = spinOf(R[i]) !== '旋轉不明' ? spinOf(R[i]) + '發球' : k.serve.length;
        if (!key) return;
        by[key] = by[key] || [0, 0];
        by[key][0] += k.winner === p; by[key][1]++;
      });
      const best = Object.entries(by).filter(([, v]) => v[1] >= 2).sort((a, b) => b[1][0] / b[1][1] - a[1][0] / a[1][1])[0];
      if (best) out.push(`<b>${esc(n[p])}</b> 最有效的發球是「${best[0]}」：${best[1][1]} 次拿下 ${best[1][0]} 分。`);
    }
    const shortR = [], longR = [];
    R.forEach((r, i) => (r.shots.length <= 3 ? shortR : r.shots.length >= 6 ? longR : []).push(K[i].winner));
    for (const [list, label] of [[shortR, '前三板'], [longR, '六拍以上相持']]) {
      if (list.length < 3) continue;
      const a = list.filter(w => w === 'A').length, p = a * 2 >= list.length ? 'A' : 'B';
      out.push(`${label}較佔優勢的是 <b>${esc(n[p])}</b>（${Math.max(a, list.length - a)}/${list.length}）。`);
    }
    return out.length ? out : ['回合數還不夠，多打幾分再來看。'];
  }

  function prep(id) {
    const c = $(id), g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    return [c, g];
  }

  function drawFlow() {
    const [c, g] = prep('flow');
    let a = 0, b = 0;
    const pts = [[0, 0], ...S.computed.map(k => [(a += k.winner === 'A' ? 1 : 0), (b += k.winner === 'B' ? 1 : 0)])];
    const max = Math.max(5, a, b);
    const X = i => 36 + (i / Math.max(1, pts.length - 1)) * (c.width - 56);
    const Y = v => c.height - 26 - (v / max) * (c.height - 46);
    g.font = '14px sans-serif'; g.fillStyle = '#8d8f94'; g.strokeStyle = 'rgba(255,255,255,.08)';
    for (let v = 0; v <= max; v += Math.ceil(max / 4)) { g.beginPath(); g.moveTo(36, Y(v)); g.lineTo(c.width - 20, Y(v)); g.stroke(); g.fillText(v, 8, Y(v) + 5); }
    g.fillText('回合 →（累計得分）', c.width - 160, c.height - 6);
    [C.A, C.B].forEach((col, s) => {
      g.strokeStyle = col; g.lineWidth = 2;
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(i), Y(p[s])) : g.moveTo(X(i), Y(p[s])))); g.stroke();
          });
  }

  function drawHeat() {
    const [c, g] = prep('heat');
    const x = 20, y = 20, w = c.width - 40, h = w * (Analysis.TABLE_W / Analysis.TABLE_L);
    g.fillStyle = '#16324f'; g.fillRect(x, y, w, h);
    g.globalCompositeOperation = 'lighter';
    let n = 0;
    S.rallies.forEach((r, i) => r.shots.forEach((s, j) => {
      if (!s.land) return;
      n++;
      const px = x + (s.land.u / Analysis.TABLE_L) * w, py = y + (s.land.v / Analysis.TABLE_W) * h;
      const col = hitter(i, j) === 'A' ? '233,179,95' : '99,179,230';
      const gr = g.createRadialGradient(px, py, 0, px, py, 26);
      gr.addColorStop(0, `rgba(${col},.55)`); gr.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = gr; g.fillRect(px - 26, py - 26, 52, 52);
    }));
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = 'rgba(255,255,255,.8)'; g.lineWidth = 2; g.strokeRect(x, y, w, h);
    g.beginPath(); g.moveTo(x, y + h / 2); g.lineTo(x + w, y + h / 2); g.stroke();
    g.lineWidth = 5; g.beginPath(); g.moveTo(x + w / 2, y - 6); g.lineTo(x + w / 2, y + h + 6); g.stroke();
    g.fillStyle = '#8d8f94'; g.font = '14px sans-serif';
    g.fillText(n ? `${n} 個落點・顏色 = 擊球者（左右端混合各局）` : '沒有落點資料', x, y + h + 24);
  }

  // ---------- 匯出 ----------
  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function exportCSV() {
    const n = names();
    const rows = [['回合', '時間', '局', '發球者', '旋轉', '長度', '落點', '拍數', '球路', '得分者', '原因', '已確認', '比分']];
    S.computed.forEach((k, i) => {
      const r = S.rallies[i];
      rows.push([i + 1, fmt(r.start), k.before.game, n[k.server], r.spin, k.serve.length || '', k.serve.lane || '', r.shots.length, r.shots.map(s => s.type).join('>'), n[k.winner], k.reason, k.confirmed ? '是' : '否', `${k.after.a}:${k.after.b}`]);
    });
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`).join(',')).join('\n');
    save(new Blob(['\ufeff' + csv], { type: 'text/csv' }), 'pingpong-rallies.csv');
  }

  let recorder = null;
  const film = document.createElement('canvas');
  film.width = 1280; film.height = 720;
  // 匯出畫面 = 實拍 + 球路 + 比分 + 右下角 3D 模擬
  function composite(v) {
    const g = film.getContext('2d');
    g.drawImage(video, 0, 0, 1280, 720);
    g.drawImage(stage, 0, 0, 1280, 720);
    Overlay.scorebug(g, v);
    g.fillStyle = 'rgba(10,11,13,.86)'; g.fillRect(824, 444, 432, 252);
    g.drawImage($('sim'), 824, 444, 432, 252);
  }
  function record() {
    if (recorder) return recorder.stop();
    if (!window.MediaRecorder || !film.captureStream) return toast('此瀏覽器不支援錄製');
    const stream = film.captureStream(30);
    if (video.captureStream) video.captureStream().getAudioTracks().forEach(t => stream.addTrack(t));
    const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    const chunks = [];
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 });
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = () => {
      save(new Blob(chunks, { type }), `pingpong-analysis.${type.includes('mp4') ? 'mp4' : 'webm'}`);
      recorder = null; $('recBtn').textContent = '匯出分析影片';
      toast('影片已下載');
    };
    seekTo(0); setPlaying(true); recorder.start();
    $('recBtn').textContent = '停止並下載';
    toast('錄製中：按原速播完會自動下載，請讓此分頁保持在前景');
    video.addEventListener('ended', () => recorder && recorder.stop(), { once: true });
  }

  // ---------- 事件 ----------
  $('file').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });
  $('sampleBtn').addEventListener('click', loadSample);
  $('backBtn').addEventListener('click', loadSample);
  ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); document.body.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop' || !e.relatedTarget) document.body.classList.remove('drag'); }));
  document.addEventListener('drop', e => loadFile(e.dataTransfer.files[0]));

  stage.addEventListener('click', e => {
    if (S.mode === 'play') return setPlaying(video.paused);
    if (S.mode !== 'calibrate' || S.corners.length >= 4) return;
    const b = stage.getBoundingClientRect();
    const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    S.corners.push([x, y]); updateCalib();
  });
  $('undoBtn').onclick = () => { S.corners.pop(); updateCalib(); };
  $('manualBtn').onclick = () => { S.corners = []; $('calibInfo').textContent = '請依序點四個桌角。'; updateCalib(); };
  $('autoBtn').onclick = () => { if (!S.detecting) detectCorners(); };
  $('runBtn').onclick = runFull;
  $('cancelBtn').onclick = () => { S.abort?.abort(); show('calibrate'); };
  $('calibSeek').oninput = e => { video.currentTime = (e.target.value / 1000) * S.duration; };

  $('playBtn').onclick = () => { if (video.paused && video.ended) seekTo(0); setPlaying(video.paused); };
  video.addEventListener('play', () => { if (S.mode === 'play') $('playBtn').textContent = '暫停'; });
  video.addEventListener('pause', () => { $('playBtn').textContent = '播放'; });
  $('muteBtn').onclick = () => { video.muted = !video.muted; $('muteBtn').textContent = video.muted ? '開聲音' : '靜音'; };
  $('track').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b) return seekTo(S.rallies[+b.dataset.i].start - 0.3);
    const box = $('track').getBoundingClientRect();
    seekTo(((e.clientX - box.left) / box.width) * S.duration);
  });
  document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => {
    sim.setView(b.dataset.view);
    document.querySelectorAll('[data-view]').forEach(x => x.classList.toggle('on', x === b));
  }));
  $('prevBtn').onclick = () => jump(-1);
  $('nextBtn').onclick = () => jump(1);
  $('speed').onchange = e => { video.playbackRate = +e.target.value; };
  $('hudBtn').onclick = () => { S.hud = !S.hud; };
  $('recBtn').onclick = record;
  $('csvBtn').onclick = exportCSV;
  $('jsonBtn').onclick = () => save(new Blob([JSON.stringify({ names: names(), ...opts(), games: S.history, rallies: S.rallies.map((r, i) => ({ ...r, path: undefined, moves: undefined, winner: S.computed[i].winner, server: S.computed[i].server, hitters: S.computed[i].hitters })) }, null, 2)], { type: 'application/json' }), 'pingpong-analysis.json');

  ['nameA', 'nameB', 'firstServer', 'bestOf', 'swap'].forEach(id => $(id).addEventListener('input', () => { if (S.mode === 'play') { recompute(); S.lastIdx = null; } labels(); }));
  function labels() { const n = names(); $('labelA').textContent = n.A; $('labelB').textContent = n.B; $('firstServer').options[0].textContent = n.A; $('firstServer').options[1].textContent = n.B; }

  $('rallyBody').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const i = +b.dataset.i, r = S.rallies[i];
    if (b.classList.contains('go')) { seekTo(r.start - 0.3); setPlaying(true); return $('screen').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    if (b.classList.contains('win')) return setWinner(i, b.dataset.w);
    if (b.classList.contains('chip')) {
      const s = r.shots[+b.dataset.j], list = Analysis.STROKES.slice(1);
      s.type = list[(list.indexOf(s.type) + 1) % list.length];
    } else if (b.classList.contains('del')) S.rallies.splice(i, 1);
    else if (b.classList.contains('inc')) {
      const t = r.shots[r.shots.length - 1].t;
      r.shots.push({ t: Math.min(r.end, t + 0.4), interval: 0.4, side: r.shots[r.shots.length - 1].side == null ? null : 1 - r.shots[r.shots.length - 1].side, speed: null, arc: 0, land: null, landDepth: null, type: '回球' });
    } else if (b.classList.contains('dec') && r.shots.length > 1) r.shots.pop();
    recompute(); S.lastIdx = null;
  });
  $('rallyBody').addEventListener('change', e => {
    if (!e.target.classList.contains('spin')) return;
    S.rallies[+e.target.dataset.i].spin = e.target.value;
    recompute(); S.lastIdx = null;
  });
  document.querySelectorAll('[data-spin]').forEach(b => b.addEventListener('click', () => {
    const i = curIdx();
    if (i < 0) return;
    S.rallies[i].spin = b.dataset.spin; recompute(); S.lastIdx = null;
    toast(`第 ${i + 1} 回合發球：${b.dataset.spin}`);
  }));
  $('winA').onclick = () => setWinner(curIdx(), 'A');
  $('winB').onclick = () => setWinner(curIdx(), 'B');

  document.addEventListener('keydown', e => {
    if (document.body.classList.contains('cover') || S.mode !== 'play' || e.metaKey || e.ctrlKey || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); $('playBtn').click(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); jump(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); jump(1); }
    else if (e.key === '1') setWinner(curIdx(), 'A');
    else if (e.key === '2') setWinner(curIdx(), 'B');
  });

  window.addEventListener('spinlab:enter', () => { if (S.mode === 'play') setPlaying(true); });

  labels();
  show('idle');
  requestAnimationFrame(frame);
  window.__app = { S, viewAt, seekTo };
  loadSample();
})();
