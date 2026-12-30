// 3D 球桌模擬：用重建出的球座標即時繪製，可拖曳旋轉、切換視角。
(function () {
  const L = 274, W = 152.5, FLOOR = -76, NET = 15.25;
  const VIEWS = { broadcast: [0, 24], side: [0, 3], top: [0, 89.5], end: [90, 17] };
  const { C, FONT } = window.Overlay;

  function create(canvas) {
    const g = canvas.getContext('2d');
    const view = { yaw: 0, pitch: 24, ty: 0, tp: 24, zoom: 1, cx: 0.5, cy: 0.52 };
    let drag = null;
    canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY, view.ty, view.tp]; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      view.ty = drag[2] + (e.clientX - drag[0]) * 0.4;
      view.tp = Math.max(2, Math.min(89.5, drag[3] + (e.clientY - drag[1]) * 0.3));
    });
    canvas.addEventListener('pointerup', () => { drag = null; });

    function project(u, v, z) {
      const a = (view.yaw * Math.PI) / 180, b = (view.pitch * Math.PI) / 180;
      const x = u - L / 2, y = v - W / 2, h = z + 6;
      const x1 = x * Math.cos(a) - y * Math.sin(a), y1 = x * Math.sin(a) + y * Math.cos(a);
      const depth = 620 - (y1 * Math.cos(b) + h * Math.sin(b));
      const f = (canvas.width * 1.1 * view.zoom) / Math.max(60, depth);
      return [canvas.width * view.cx + x1 * f, canvas.height * view.cy - (h * Math.cos(b) - y1 * Math.sin(b)) * f, f];
    }
    const path = pts => { g.beginPath(); pts.forEach((p, i) => { const q = project(...p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); };
    const line = (pts, color, width) => { path(pts); g.strokeStyle = color; g.lineWidth = width; g.stroke(); };
    const fill = (pts, color) => { path(pts); g.closePath(); g.fillStyle = color; g.fill(); };
    const ring = (u, v, z, r, color, width, solid) => {
      const pts = [];
      for (let i = 0; i <= 32; i++) pts.push([u + Math.cos((i / 32) * 6.2832) * r, v + Math.sin((i / 32) * 6.2832) * r, z]);
      solid ? fill(pts, color) : line(pts, color, width);
    };
    const label = (text, u, v, z, color, size) => {
      const [x, y] = project(u, v, z);
      g.fillStyle = color; g.font = `500 ${size}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'bottom';
      g.fillText(text, x, y);
    };

    // s: { ball:{u,v,z}|null, trail:[], history:[[pts]], lands:[{u,v,n,who}], players:[{u,v,name,who}], who, clearance }
    function render(s) {
      view.yaw += (view.ty - view.yaw) * 0.14;
      view.pitch += (view.tp - view.pitch) * 0.14;
      const k = canvas.width / 960;
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.lineJoin = g.lineCap = 'round';

      for (let u = -150; u <= L + 150; u += 57.4) line([[u, -120, FLOOR], [u, W + 120, FLOOR]], 'rgba(255,255,255,.055)', k);
      for (let v = -120; v <= W + 120; v += 49) line([[-150, v, FLOOR], [L + 150, v, FLOOR]], 'rgba(255,255,255,.055)', k);

      const player = p => {
        const col = C[p.who], u = Math.max(-190, Math.min(L + 190, p.u)), v = Math.max(-90, Math.min(W + 90, p.v));
        // 只標位置：地面圓環＋一根細標桿
        ring(u, v, FLOOR, 22, col, 1.5 * k);
        ring(u, v, FLOOR, 5, col, 0, true);
        g.globalAlpha = 0.55;
        line([[u, v, FLOOR], [u, v, 62]], col, 1.5 * k);
        g.globalAlpha = 1;
        label(p.name, u, v, 68, col, 14 * k);
      };
      const players = s.players.slice().sort((a, b) => project(a.u, a.v, 0)[2] - project(b.u, b.v, 0)[2]);
      players.filter(p => project(p.u, p.v, 0)[2] <= project(L / 2, W / 2, 0)[2]).forEach(player);

      for (const u of [30, L - 30]) for (const v of [14, W - 14]) line([[u, v, 0], [u, v, FLOOR]], '#2b3038', 5 * k);
      fill([[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0]], '#16324f');
      line([[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0], [0, 0, 0]], 'rgba(241,239,233,.85)', 1.6 * k);
      line([[0, W / 2, 0], [L, W / 2, 0]], 'rgba(241,239,233,.3)', k);

      // 本回合之前的球路與落點
      for (const h of s.history) line(h.pts.map(p => [p.u, p.v, p.z]), h.who === 'A' ? 'rgba(233,179,95,.22)' : 'rgba(99,179,230,.22)', 1.2 * k);
      for (const d of s.lands) {
        ring(d.u, d.v, 0.3, 6, C[d.who], 0, true);
        if (d.age < 0.6) ring(d.u, d.v, 0.3, 6 + (d.age / 0.6) * 14, C[d.who], 1.2 * k);
        label(String(d.n), d.u, d.v, 5, '#f1efe9', 12 * k);
      }

      const netPts = [[L / 2, -15, 0], [L / 2, W + 15, 0], [L / 2, W + 15, NET], [L / 2, -15, NET]];
      fill(netPts, 'rgba(241,239,233,.07)');
      for (let v = -15; v <= W + 15; v += 9) line([[L / 2, v, 0], [L / 2, v, NET]], 'rgba(241,239,233,.14)', 0.6 * k);
      line([[L / 2, -15, NET], [L / 2, W + 15, NET]], 'rgba(241,239,233,.9)', 1.8 * k);

      if (s.ball) {
        const b = s.ball;
        ring(b.u, b.v, 0.4, 5, 'rgba(0,0,0,.45)', 0, true);
        line([[b.u, b.v, 0], [b.u, b.v, b.z]], 'rgba(241,239,233,.22)', k);
        for (let i = 1; i < s.trail.length; i++) {
          g.globalAlpha = i / s.trail.length;
          line([s.trail[i - 1], s.trail[i]].map(p => [p.u, p.v, p.z]), C[s.who], (1 + (i / s.trail.length) * 2.5) * k);
        }
        g.globalAlpha = 1;
        const [x, y, f] = project(b.u, b.v, b.z);
        g.beginPath(); g.arc(x, y, Math.max(3.5 * k, f * 2.6), 0, 7); g.fillStyle = '#fff'; g.fill();
        label(`${Math.max(0, b.z).toFixed(0)} cm`, b.u, b.v, b.z + 9, '#f1efe9', 13 * k);
      }
      players.filter(p => project(p.u, p.v, 0)[2] > project(L / 2, W / 2, 0)[2]).forEach(player);
    }

    return {
      render,
      orbit(yaw, pitch, zoom, cx, cy) { Object.assign(view, { yaw, pitch, ty: yaw, tp: pitch, zoom, cx, cy }); },
      setView(name) { const v = VIEWS[name]; view.ty = v[0]; view.tp = v[1]; view.zoom = name === 'top' ? 1.05 : 1; },
    };
  }

  window.Sim = { create };
})();
