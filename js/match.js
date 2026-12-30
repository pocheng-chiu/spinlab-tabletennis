// 桌球規則與比分。整場比分永遠由 rallies 重新推算，任何一分改判都會連動更新。
(function (root) {
  const other = p => (p === 'A' ? 'B' : 'A');

  // 11 分制：每 2 分換發，10:10 之後每分換發。
  function serverOf(a, b, firstServer) {
    const total = a + b;
    const turns = a >= 10 && b >= 10 ? 10 + (total - 20) : Math.floor(total / 2);
    return turns % 2 === 0 ? firstServer : other(firstServer);
  }

  function gameOver(a, b) {
    return Math.max(a, b) >= 11 && Math.abs(a - b) >= 2;
  }

  // opts: { firstServer:'A'|'B', bestOf:5 }
  function replay(rallies, opts) {
    const need = Math.ceil((opts.bestOf || 5) / 2);
    let a = 0, b = 0, game = 1, ga = 0, gb = 0;
    const history = [];
    const states = rallies.map(r => {
      const matchDone = ga >= need || gb >= need;
      // 每局交換發球先後與球桌端
      const first = game % 2 === 1 ? opts.firstServer : other(opts.firstServer);
      const server = serverOf(a, b, first);
      const before = { a, b, ga, gb, game, server, aOnLeftEnd: game % 2 === 1 };
      if (!matchDone && r.winner) {
        if (r.winner === 'A') a++; else b++;
      }
      const after = { a, b, ga, gb, game };
      let gameWon = null;
      if (!matchDone && gameOver(a, b)) {
        gameWon = a > b ? 'A' : 'B';
        if (gameWon === 'A') ga++; else gb++;
        history.push({ a, b });
        after.ga = ga; after.gb = gb;
        a = 0; b = 0; game++;
      }
      return { before, after, gameWon };
    });
    return { states, history, final: { a, b, ga, gb, game } };
  }

  // 第 n 拍（從 0 起）是誰打的：單打必定輪流
  const hitterOf = (server, i) => (i % 2 === 0 ? server : other(server));

  const api = { other, serverOf, gameOver, replay, hitterOf };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Match = api;
})(this);
