// 入口封面：用範例比賽最長回合的真實球路，在 3D 球桌上循環重播。
(function () {
  const cover = document.getElementById('cover');
  const canvas = document.getElementById('coverSim');
  const sim = Sim.create(canvas);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let data = null;

  async function load() {
    const d = await (await fetch('assets/sample.json')).json();
    const cam = Scene.camera(d.corners.map(c => [c[0] * 1920, c[1] * 1080]), 1920, 1080);
    const rally = d.rallies.slice().sort((a, b) => b.shots.length - a.shots.length)[0];
    data = { rally, pts: Scene.reconstruct(rally, cam, 1920, 1080) };
  }

  function stateAt(t) {
    const { rally, pts } = data;
    const side = i => (rally.shots[i] && rally.shots[i].side ? 'B' : 'A');
    const state = { ball: null, trail: [], history: [], lands: [], who: 'A', players: [] };
    rally.shots.forEach((s, i) => {
      if (s.t > t) return;
      state.history.push({ pts: pts.filter(p => p.shot === i && p.t <= t), who: side(i) });
      if (s.land && s.land.t <= t) state.lands.push({ u: s.land.u, v: s.land.v, who: side(i), n: i + 1, age: t - s.land.t });
    });
    const now = pts.filter(p => p.t <= t && p.t > t - 0.6);
    const last = now[now.length - 1];
    if (last && t - last.t < 0.2) {
      const next = pts.find(p => p.t > t && p.shot === last.shot);
      const q = next && next.t - last.t < 0.2 ? (t - last.t) / (next.t - last.t) : 0;
      state.ball = q ? { u: last.u + (next.u - last.u) * q, v: last.v + (next.v - last.v) * q, z: last.z + (next.z - last.z) * q } : last;
      state.trail = [...now, state.ball];
      state.who = side(last.shot);
    }
    return state;
  }

  function frame(ts) {
    if (!document.body.classList.contains('cover')) return;
    const box = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const narrow = box.width < 900;
    const s = still ? 0 : ts / 1000;
    sim.orbit(-24 + Math.sin(s * 0.16) * 20, 20 + Math.sin(s * 0.11) * 5, narrow ? 1.05 : 0.76, narrow ? 0.5 : 0.69, narrow ? 0.76 : 0.57);
    if (data) {
      const span = data.rally.end - data.rally.start + 1.2;
      sim.render(stateAt(data.rally.start + (still ? span * 0.8 : (ts / 1400) % span)));
    }
    requestAnimationFrame(frame);
  }

  function leave() {
    if (!document.body.classList.contains('cover')) return;
    document.body.classList.remove('cover');
    window.dispatchEvent(new Event('spinlab:enter'));
  }

  document.getElementById('enterBtn').addEventListener('click', leave);
  document.getElementById('file').addEventListener('change', leave);
  document.addEventListener('drop', leave);

  if (location.hash === '#app') cover.hidden = true, document.body.classList.remove('cover');
  else {
    load().catch(e => console.warn('封面資料載入失敗', e));
    requestAnimationFrame(frame);
  }
})();
