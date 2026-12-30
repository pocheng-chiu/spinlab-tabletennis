// 單鏡頭 3D 重建：四個桌角 → 攝影機位置 → 把影像上的球點反投影回立體空間（推估值）。
(function (root) {
  const L = 274, W = 152.5;
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const n = Math.hypot(...a); return a.map(v => v / n); };

  // corners: 像素座標（左遠、右遠、右近、左近）。世界座標：x 沿球桌、y 由遠到近、z 向下（右手系）
  function camera(corners, vw, vh) {
    const table = [[0, 0], [L, 0], [L, W], [0, W]];
    const M = [];
    table.forEach(([X, Y], i) => {
      const x = corners[i][0] - vw / 2, y = corners[i][1] - vh / 2;
      M.push([X, Y, 1, 0, 0, 0, -x * X, -x * Y, x]);
      M.push([0, 0, 0, X, Y, 1, -y * X, -y * Y, y]);
    });
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k < 9; k++) M[r][k] -= f * M[c][k];
      }
    }
    const h = M.map((r, i) => r[8] / r[i]);
    const h1 = [h[0], h[3], h[6]], h2 = [h[1], h[4], h[7]], h3 = [h[2], h[5], 1];
    // 焦距由旋轉矩陣兩欄「正交、等長」的條件求出
    const est = [];
    const a = -(h1[0] * h2[0] + h1[1] * h2[1]) / (h1[2] * h2[2]);
    const b = (h2[0] ** 2 + h2[1] ** 2 - h1[0] ** 2 - h1[1] ** 2) / (h1[2] ** 2 - h2[2] ** 2);
    for (const v of [a, b]) if (v > (vw * 0.3) ** 2 && v < (vw * 3) ** 2) est.push(Math.sqrt(v));
    const f = est.length ? est[0] : vw * 0.8;
    const k = v => [v[0] / f, v[1] / f, v[2]];
    let r1 = k(h1), r2 = k(h2), t = k(h3);
    const s = (Math.hypot(...r1) + Math.hypot(...r2)) / 2;
    r1 = r1.map(v => v / s); r2 = r2.map(v => v / s); t = t.map(v => v / s);
    r1 = norm(r1); r2 = norm(sub(r2, r1.map(v => v * dot(r1, r2))));
    const r3 = cross(r1, r2);
    const C = [-dot(r1, t), -dot(r2, t), -dot(r3, t)];
    return {
      f, C,
      ray(x, y) {
        const d = [(x - vw / 2) / f, (y - vh / 2) / f, 1];
        return norm([dot(r1, d), dot(r2, d), dot(r3, d)]);
      },
    };
  }

  // 回傳 [{t,u,v,z,shot}]：u 沿球桌(cm)、v 深度、z 離桌高度
  function reconstruct(rally, cam, vw, vh) {
    const lands = rally.shots.map(s => s.land);
    const out = [];
    rally.shots.forEach((shot, i) => {
      const next = rally.shots[i + 1];
      const pts = rally.path.filter(p => p.t >= shot.t - 0.001 && (!next || p.t < next.t - 0.001));
      // 球路在俯視圖上近似直線：用本拍與前（或後）一拍的落點決定垂直平面
      const b = shot.land, a = lands[i - 1] || lands[i + 1];
      let slope = 0;
      if (a && b && Math.abs(b.u - a.u) > 40) slope = (b.v - a.v) / (b.u - a.u);
      const anchor = b || a || { u: L / 2, v: W / 2 };
      const n = norm([-slope, 1, 0]);
      for (const p of pts) {
        const d = cam.ray(p.x * vw, p.y * vh);
        const den = dot(n, d);
        if (Math.abs(den) < 1e-4) continue;
        const k = dot(n, sub([anchor.u, anchor.v, 0], cam.C)) / den;
        if (k <= 0) continue;
        const P = cam.C.map((c, j) => c + d[j] * k);
        const u = P[0], v = P[1], z = -P[2];
        if (u < -250 || u > L + 250 || v < -150 || v > W + 150 || z > 220 || z < -76) continue;
        out.push({ t: p.t, u, v, z: Math.max(z, -76), shot: i });
      }
    });
    return out;
  }

  // 每一拍過網時離網頂的高度(cm)；網高 15.25
  function netClearance(points) {
    const out = {};
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (a.shot !== b.shot || (a.u - L / 2) * (b.u - L / 2) > 0 || a.u === b.u) continue;
      const z = a.z + ((L / 2 - a.u) / (b.u - a.u)) * (b.z - a.z) - 15.25;
      if (z > -15 && z < 120 && out[a.shot] == null) out[a.shot] = z;
    }
    return out;
  }

  const api = { camera, reconstruct, netClearance, L, W };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Scene = api;
})(this);
