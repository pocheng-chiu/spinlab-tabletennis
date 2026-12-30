// 分析核心（純函式）：球的飛行段 → 回合 → 拍數、彈跳落點、球種、得分建議。
(function (root) {
  const TABLE_L = 274, TABLE_W = 152.5, NET_U = TABLE_L / 2;

  // ---------- 幾何 ----------
  // 解 8x8 線性方程，求 影像座標 → 桌面座標(cm) 的 homography
  function homography(src, dst) {
    const M = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      M.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      M.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      if (Math.abs(M[c][c]) < 1e-10) return null;
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k < 9; k++) M[r][k] -= f * M[c][k];
      }
    }
    const h = M.map((row, i) => row[8] / row[i]);
    return (x, y) => {
      const w = h[6] * x + h[7] * y + 1;
      return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
    };
  }
  const TABLE_CORNERS = [[0, 0], [TABLE_L, 0], [TABLE_L, TABLE_W], [0, TABLE_W]];

  // corners: 影像座標，順序 = 左端遠角, 右端遠角, 右端近角, 左端近角
  function tableModel(corners) {
    const toTable = homography(corners, TABLE_CORNERS);
    if (!toTable) return null;
    const mid = (a, b) => [(corners[a][0] + corners[b][0]) / 2, (corners[a][1] + corners[b][1]) / 2];
    const L = mid(0, 3), R = mid(1, 2);
    const len = Math.hypot(R[0] - L[0], R[1] - L[1]);
    const axis = [(R[0] - L[0]) / len, (R[1] - L[1]) / len];
    return { toTable, axis, len, origin: L, corners };
  }

  // ---------- 自動找桌角 ----------
  // 四條邊各用輪廓點擬直線再求交點：角落被球籃或人擋住也推得回來
  function refineQuad(quad, comp, w) {
    const rows = new Map(), cols = new Map();
    const put = (m, k, v) => { const e = m.get(k); if (!e) m.set(k, [v, v]); else { e[0] = Math.min(e[0], v); e[1] = Math.max(e[1], v); } };
    for (const p of comp.cells) if (comp.mask[p]) { put(rows, (p / w) | 0, p % w); put(cols, p % w, (p / w) | 0); }
    const edge = [];
    for (const [y, [a, b]] of rows) edge.push([a, y], [b, y]);
    for (const [x, [a, b]] of cols) edge.push([x, a], [x, b]);
    const lines = quad.map((a, i) => {
      const b = quad[(i + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let n = [(a[1] - b[1]) / len, (b[0] - a[0]) / len], c = n[0] * a[0] + n[1] * a[1];
      const near = edge.filter(p => {
        const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (len * len);
        return t > 0.02 && t < 0.98 && Math.abs(n[0] * p[0] + n[1] * p[1] - c) < Math.max(10, len * 0.2);
      });
      // 取支持點最多的直線（方向不能偏離原邊太多），遮擋造成的假邊自然落選
      const n0 = n, step = Math.max(1, Math.floor(near.length / 60));
      let inliers = [];
      for (let u = 0; u < near.length; u += step) for (let v = u + step; v < near.length; v += step) {
        const dx = near[v][0] - near[u][0], dy = near[v][1] - near[u][1], d = Math.hypot(dx, dy);
        if (d < len * 0.15) continue;
        const m = [-dy / d, dx / d];
        if (Math.abs(m[0] * n0[0] + m[1] * n0[1]) < 0.9) continue;
        const k = m[0] * near[u][0] + m[1] * near[u][1];
        const pts = near.filter(p => Math.abs(m[0] * p[0] + m[1] * p[1] - k) <= 1.5);
        if (pts.length > inliers.length) inliers = pts;
      }
      if (inliers.length >= 10) {
        const mx = inliers.reduce((t, p) => t + p[0], 0) / inliers.length, my = inliers.reduce((t, p) => t + p[1], 0) / inliers.length;
        let xx = 0, xy = 0, yy = 0;
        for (const p of inliers) { xx += (p[0] - mx) ** 2; xy += (p[0] - mx) * (p[1] - my); yy += (p[1] - my) ** 2; }
        const ang = 0.5 * Math.atan2(2 * xy, xx - yy);
        n = [-Math.sin(ang), Math.cos(ang)];
        c = n[0] * mx + n[1] * my;
      }
      return { n, c };
    });
    return quad.map((p, i) => {
      const a = lines[(i + 3) % 4], b = lines[i];
      const det = a.n[0] * b.n[1] - a.n[1] * b.n[0];
      if (Math.abs(det) < 0.05) return p;
      const q = [(a.c * b.n[1] - b.c * a.n[1]) / det, (a.n[0] * b.c - b.n[0] * a.c) / det];
      return Math.hypot(q[0] - p[0], q[1] - p[1]) < w * 0.08 ? q : p;
    });
  }

  // rgba 小圖 → 最大的藍/綠色檯面 → 凸包裡面積最大的四邊形。回傳像素座標（左遠、右遠、右近、左近）或 null
  function findTable(data, w, h) {
    let best = null;
    for (const [lo, hi] of [[195, 255], [120, 180]]) {
      const mask = new Uint8Array(w * h);
      for (let p = 0, i = 0; p < w * h; p++, i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
        if (max < 45 || d < max * 0.4) continue;
        let hue = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        hue = (hue * 60 + 360) % 360;
        if (hue >= lo && hue <= hi) mask[p] = 1;
      }
      // 膨脹兩格，把球網和白線切開的兩半接起來
      const grown = new Uint8Array(w * h);
      for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++)
        if (mask[y * w + x]) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) grown[(y + dy) * w + x + dx] = 1;
      for (let s = 0; s < w * h; s++) {
        if (!grown[s]) continue;
        const stack = [s], cells = [];
        grown[s] = 0;
        while (stack.length) {
          const p = stack.pop();
          cells.push(p);
          const x = p % w;
          for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < w * h && grown[q]) { grown[q] = 0; stack.push(q); }
        }
        if (cells.length > w * h * 0.03 && (!best || cells.length > best.cells.length)) best = { cells, mask };
      }
    }
    if (!best) return null;
    // 每一列取原始色塊的最左、最右點當輪廓
    const rows = new Map();
    let count = 0;
    for (const p of best.cells) {
      if (!best.mask[p]) continue;
      count++;
      const x = p % w, y = (p / w) | 0, e = rows.get(y);
      if (!e) rows.set(y, [x, x]);
      else { e[0] = Math.min(e[0], x); e[1] = Math.max(e[1], x); }
    }
    const pts = [];
    for (const [y, [a, b]] of rows) pts.push([a, y], [b, y]);
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = list => {
      const out = [];
      for (const p of list) {
        while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
        out.push(p);
      }
      return out.slice(0, -1);
    };
    let hull = half(pts).concat(half(pts.slice().reverse()));
    if (hull.length < 4) return null;
    const area = q => Math.abs(q.reduce((s, p, i) => s + p[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * p[1], 0)) / 2;
    // 逐一拿掉對面積貢獻最小的頂點，剩四個
    while (hull.length > 4) {
      let k = 0, min = Infinity;
      for (let i = 0; i < hull.length; i++) {
        const t = Math.abs(cross(hull[(i + hull.length - 1) % hull.length], hull[i], hull[(i + 1) % hull.length]));
        if (t < min) { min = t; k = i; }
      }
      hull.splice(k, 1);
    }
    const fill = count / area(hull);
    if (fill < 0.7 || area(hull) < w * h * 0.03) return null;
    hull = refineQuad(hull, best, w);
    const byY = hull.slice().sort((a, b) => a[1] - b[1]);
    const [farL, farR] = byY.slice(0, 2).sort((a, b) => a[0] - b[0]);
    const [nearL, nearR] = byY.slice(2).sort((a, b) => a[0] - b[0]);
    // 只接受側面視角：長邊要明顯是水平的那兩條
    if (farR[0] - farL[0] < (nearL[1] - farL[1]) * 1.5) return null;
    return [farL, farR, nearR, nearL];
  }

  // ---------- 球軌跡 ----------
  // frames: [{t, fi, cands:[{x,y}]}]。只留下「快、方向一致」的飛行段；長度單位一律相對球桌在畫面中的長度。
  function findFlights(frames, model) {
    const u = model.len / 300; // 參數以球桌長 300px 為基準
    let live = [];
    const done = [];
    for (const fr of frames) {
      const used = new Set();
      live.sort((a, b) => b.length - a.length);
      for (const tr of live) {
        const l = tr[tr.length - 1], p = tr[tr.length - 2], gap = fr.fi - l.fi;
        if (gap <= 0) continue;
        let best = -1, bd = Infinity;
        fr.cands.forEach((q, i) => {
          if (used.has(i)) return;
          const dx = q.x - l.x, dy = q.y - l.y, step = Math.hypot(dx, dy) / gap;
          let cost;
          if (p) {
            const vx = (l.x - p.x) / (l.fi - p.fi), vy = (l.y - p.y) / (l.fi - p.fi);
            cost = Math.hypot(dx - vx * gap, dy - vy * gap);
            if (cost > 9 * u + Math.hypot(vx, vy) * 0.45 * gap || dx * vx + dy * vy < 0) return;
          } else {
            const along = Math.abs(dx * model.axis[0] + dy * model.axis[1]);
            if (step < 3 * u || step > 45 * u || along < Math.hypot(dx, dy) * 0.5) return;
            cost = 20 * u + step * 0.3;
          }
          if (cost < bd) { bd = cost; best = i; }
        });
        if (best >= 0) {
          used.add(best);
          tr.push({ x: fr.cands[best].x, y: fr.cands[best].y, t: fr.t, fi: fr.fi });
        }
      }
      fr.cands.forEach((q, i) => { if (!used.has(i)) live.push([{ x: q.x, y: q.y, t: fr.t, fi: fr.fi }]); });
      live = live.filter(tr => {
        if (fr.fi - tr[tr.length - 1].fi <= (tr.length > 1 ? 3 : 2)) return true;
        if (tr.length >= 4) done.push(tr);
        return false;
      });
    }
    done.push(...live.filter(tr => tr.length >= 4));
    const along = p => (p.x - model.origin[0]) * model.axis[0] + (p.y - model.origin[1]) * model.axis[1];
    return done.map(pts => {
      const a = pts[0], b = pts[pts.length - 1], s0 = along(a), s1 = along(b);
      const travel = Math.abs(s1 - s0);
      if (travel < model.len * 0.18 || travel / (b.fi - a.fi) < 4 * u) return null;
      return { t0: a.t, t1: b.t, s0, s1, dir: Math.sign(s1 - s0), cross: (s0 - model.len / 2) * (s1 - model.len / 2) < 0, pts };
    }).filter(Boolean).sort((a, b) => a.t0 - b.t0);
  }

  // 彈跳：畫面上下墜轉上升，且該點落在桌面內
  function findBounces(pts, model) {
    const out = [], rise = model.len * 0.004;
    let last = -1;
    for (let i = 2; i < pts.length - 2; i++) {
      const p = pts[i], a = pts[i - 2], b = pts[i + 2];
      if (b.t - a.t > 0.35) continue;
      if (!(p.y >= pts[i - 1].y && p.y >= pts[i + 1].y && p.y - a.y > rise && p.y - b.y > rise)) continue;
      const [u, v] = model.toTable(p.x, p.y);
      if (u < -8 || u > TABLE_L + 8 || v < -8 || v > TABLE_W + 8 || p.t - last < 0.12) continue;
      out.push({ t: p.t, x: p.x, y: p.y, u, v });
      last = p.t;
    }
    return out;
  }

  // ---------- 旋轉推估 ----------
  // 落桌後沿球桌方向的速度比：上旋往前衝（比值高），下旋被煞住（比值低）
  function bounceKick(path, t, model) {
    const i = path.findIndex(p => Math.abs(p.t - t) < 0.001);
    if (i < 0) return null;
    const along = p => p.x * model.axis[0] + p.y * model.axis[1];
    const speed = ps => {
      if (ps.length < 3 || Math.abs(ps[ps.length - 1].t - ps[0].t) > 0.4) return null;
      const mt = ps.reduce((a, p) => a + p.t, 0) / ps.length, ms = ps.reduce((a, p) => a + along(p), 0) / ps.length;
      return ps.reduce((a, p) => a + (p.t - mt) * (along(p) - ms), 0) / ps.reduce((a, p) => a + (p.t - mt) ** 2, 0);
    };
    const before = speed(path.slice(Math.max(0, i - 4), i + 1)), after = speed(path.slice(i, i + 5));
    if (!before || after == null) return null;
    const k = after / before;
    return k > 0.2 && k < 1.6 ? k : null;
  }

  // swing: 擊球瞬間持拍手的揮動角度（度，向上為正）；kick: 落桌速度比。兩者都沒有就回 null。
  function estimateSpin(swing, kick) {
    const a = swing == null ? null : swing > 20 ? 1 : swing < -20 ? -1 : 0;
    const b = kick == null ? null : kick > 0.9 ? 1 : kick < 0.66 ? -1 : 0;
    if (a == null && b == null) return null;
    if (a && b && a !== b) return { label: '無法判定', conf: '低' };
    const sum = (a || 0) + (b || 0);
    return { label: sum > 0 ? '上旋' : sum < 0 ? '下旋' : '不轉', conf: Math.abs(sum) === 2 ? '中' : '低' };
  }

  // ---------- 回合彙整 ----------
  const SPINS = ['未標記', '下旋', '側下旋', '側上旋', '上旋', '不轉', '逆旋轉'];
  const STROKES = ['發球', '搓球', '擺短', '推擋', '拉球', '快攻', '扣殺', '削球', '挑打', '回球'];

  function classifyStroke(i, speed, arc, landDepth) {
    if (i === 0) return '發球';
    if (speed == null) return '回球';
    if (speed > 38 && arc < 0.12) return '扣殺';
    if (speed > 26) return arc > 0.14 ? '拉球' : '快攻';
    if (speed < 15) return landDepth != null && landDepth < 55 ? '擺短' : '搓球';
    return '推擋';
  }

  const depthName = d => (d < 55 ? '短球' : d < 100 ? '半出台' : '長球');

  // 依落點在接球者的 反手/中路/正手（右手持拍）
  function laneName(v, onLeftEnd) {
    const t = v / TABLE_W;
    const nearSide = t > 0.62, farSide = t < 0.38;
    if (!nearSide && !farSide) return '中路';
    // 左端選手面向右，其右手邊是鏡頭近側
    return (onLeftEnd ? nearSide : farSide) ? '正手位' : '反手位';
  }

  // 一組飛行段 → 一個回合。同方向且緊接著的飛行段（例如發球在己方彈一下）算同一拍。
  function buildRally(flights, model) {
    const merged = [];
    for (const f of flights) {
      const m = merged[merged.length - 1];
      if (m && m.dir === f.dir && f.t0 - m.t1 < 0.5) { m.t1 = f.t1; m.s1 = f.s1; m.pts = m.pts.concat(f.pts); }
      else merged.push({ ...f });
    }
    const shots = merged.map((m, i) => {
      const bounces = findBounces(m.pts, model);
      const land = bounces.length ? bounces[bounces.length - 1] : null;
      const dt = Math.max(0.08, m.t1 - m.t0);
      const speed = Math.min(110, (Math.abs(m.s1 - m.s0) / model.len) * 2.74 / dt * 3.6);
      const a = m.pts[0], b = m.pts[m.pts.length - 1];
      const arc = Math.max(0, (Math.min(a.y, b.y) - Math.min(...m.pts.map(p => p.y))) / model.len);
      const landDepth = land ? Math.abs(land.u - NET_U) : null;
      return {
        t: m.t0, interval: i ? m.t0 - merged[i - 1].t0 : 0, side: m.dir > 0 ? 0 : 1, speed, arc, landDepth,
        land: land ? { u: land.u, v: land.v, t: land.t } : null,
        type: classifyStroke(i, speed, arc, landDepth),
      };
    });
    const path = merged.flatMap(m => m.pts).sort((a, b) => a.t - b.t);
    return { start: merged[0].t0, end: merged[merged.length - 1].t1, shots, path, spin: '未標記' };
  }

  // 空檔超過 1.3 秒就是下一回合；沒有任何一段過網又落桌的（撿球、丟球）不算
  function buildRallies(flights, model) {
    const groups = [];
    for (const f of flights) {
      const g = groups[groups.length - 1];
      if (g && f.t0 - g.end < 1.3) { g.list.push(f); g.end = Math.max(g.end, f.t1); }
      else groups.push({ list: [f], end: f.t1 });
    }
    return groups.filter(g => g.list.some(f => f.cross && findBounces(f.pts, model).length))
      .map(g => buildRally(g.list, model));
  }

  // 得分建議。lastHitter: 'A'|'B'
  function judge(rally, lastHitter, aOnLeftEnd) {
    const n = rally.shots.length;
    const opp = lastHitter === 'A' ? 'B' : 'A';
    const last = rally.shots[n - 1];
    if (last.land) {
      const hitterOnLeft = (lastHitter === 'A') === aOnLeftEnd;
      const landedOpp = hitterOnLeft ? last.land.u > NET_U : last.land.u < NET_U;
      if (landedOpp) return { winner: lastHitter, reason: n <= 1 ? '發球得分' : n === 3 ? '第三板得分' : '直接得分' };
      return { winner: opp, reason: n <= 1 ? '發球失誤' : '掛網失誤' };
    }
    return { winner: opp, reason: '出界／下網' };
  }

  function serveInfo(rally, server, aOnLeftEnd) {
    const s = rally.shots[0];
    const receiverOnLeft = (server === 'A') !== aOnLeftEnd;
    const length = s.landDepth == null ? null : depthName(s.landDepth);
    const lane = s.land ? laneName(s.land.v, receiverOnLeft) : null;
    const guess = rally.spinAuto && rally.spinAuto.label !== '無法判定' ? rally.spinAuto.label : null;
    return { length, lane, guess, speed: s.speed };
  }

  const api = { TABLE_L, TABLE_W, NET_U, SPINS, STROKES, TABLE_CORNERS, homography, tableModel, findTable, findFlights, findBounces, bounceKick, estimateSpin, buildRally, buildRallies, judge, serveInfo, classifyStroke, depthName, laneName };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Analysis = api;
})(this);
