// 疊在實拍影片上的圖層：只畫球路、落點和極簡比分角標，不遮住畫面。
(function () {
  const C = { A: '#e9b35f', B: '#63b3e6', ink: '#f1efe9' };
  const FONT = 'Inter,"Noto Sans TC","PingFang TC",sans-serif';

  function draw(c, v) {
    const { width: W, height: H } = c.canvas;
    const k = W / 1280;
    for (const r of v.ripples || []) {
      const q = r.age / 0.6;
      c.strokeStyle = C[r.who]; c.globalAlpha = 1 - q; c.lineWidth = 2 * k;
      c.beginPath(); c.ellipse(r.x * W, r.y * H, (6 + q * 26) * k, (2.5 + q * 10) * k, 0, 0, 7); c.stroke();
    }
    c.globalAlpha = 1;
    const t = v.trail;
    if (t && t.length > 1) {
      c.lineCap = 'round';
      for (let i = 1; i < t.length; i++) {
        const q = i / (t.length - 1);
        c.strokeStyle = C[v.trailWho]; c.globalAlpha = 0.15 + q * 0.85; c.lineWidth = (1 + q * 3) * k;
        c.beginPath(); c.moveTo(t[i - 1].x * W, t[i - 1].y * H); c.lineTo(t[i].x * W, t[i].y * H); c.stroke();
      }
      c.globalAlpha = 1;
      const p = t[t.length - 1];
      c.strokeStyle = C.ink; c.lineWidth = 1.5 * k;
      c.beginPath(); c.arc(p.x * W, p.y * H, 9 * k, 0, 7); c.stroke();
    }
  }

  // 只有匯出影片時才把比分畫進畫面（網頁上比分在影片外面）
  function scorebug(c, v) {
    const k = c.canvas.width / 1280;
    c.save(); c.scale(k, k);
    c.fillStyle = 'rgba(10,11,13,.82)'; c.fillRect(24, 24, 250, 68);
    ['A', 'B'].forEach((p, i) => {
      const y = 42 + i * 32;
      c.fillStyle = C[p]; c.fillRect(24, 24 + i * 34, 3, 34);
      c.fillStyle = C.ink; c.textBaseline = 'middle'; c.textAlign = 'left';
      c.font = `500 17px ${FONT}`; c.fillText(v.names[p] + (v.server === p ? '  •' : ''), 40, y);
      c.textAlign = 'right'; c.font = `700 22px ${FONT}`; c.fillText(String(p === 'A' ? v.a : v.b), 262, y);
    });
    c.restore();
  }

  window.Overlay = { draw, scorebug, C, FONT };
})();
