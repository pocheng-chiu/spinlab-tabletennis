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

  const api = { TABLE_L, TABLE_W, NET_U, SPINS, STROKES, TABLE_CORNERS, homography, tableModel, findFlights, findBounces, bounceKick, estimateSpin, buildRally, buildRallies, judge, serveInfo, classifyStroke, depthName, laneName };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Analysis = api;
})(this);
