// node test.js
const assert = require('assert');
const M = require('./js/match.js');
global.Analysis = require('./js/analysis.js');
const A = global.Analysis;

// 換發球
assert.deepStrictEqual([0, 1, 2, 3, 4].map(n => M.serverOf(n, 0, 'A')), ['A', 'A', 'B', 'B', 'A']);
assert.deepStrictEqual([[10, 10], [11, 10], [11, 11], [12, 11]].map(([a, b]) => M.serverOf(a, b, 'A')), ['A', 'B', 'A', 'B']);

// 一局結束、換先發、換邊
const rep = M.replay(Array(12).fill({ winner: 'A' }), { firstServer: 'A', bestOf: 5 });
assert.strictEqual(rep.states[10].gameWon, 'A');
assert.strictEqual(rep.states[11].before.server, 'B');
assert.strictEqual(rep.states[11].before.aOnLeftEnd, false);
assert.deepStrictEqual(rep.history, [{ a: 11, b: 0 }]);

// 桌角 → 桌面座標
const corners = [[100, 100], [500, 110], [560, 300], [40, 290]];
const to = A.homography(corners, A.TABLE_CORNERS);
corners.forEach((c, i) => to(...c).forEach((v, k) => assert.ok(Math.abs(v - A.TABLE_CORNERS[i][k]) < 1e-6)));

// 合成球軌跡：俯視球桌，來回三拍，每拍落桌一次
const model = A.tableModel([[0, 0], [300, 0], [300, 160], [0, 160]]);
const frames = [];
let fi = 0;
for (const [from, to2] of [[20, 280], [280, 20], [20, 280]]) {
  for (let k = 0; k < 15; k++, fi++) {
    const q = k / 15;
    const y = q < 0.7 ? 40 + (q / 0.7) * 50 : 90 - ((q - 0.7) / 0.3) * 30;
    frames.push({ t: fi / 25, fi, cands: [{ x: from + (to2 - from) * q, y }] });
  }
}
const rallies = A.buildRallies(A.findFlights(frames, model), model);
assert.strictEqual(rallies.length, 1);
assert.deepStrictEqual(rallies[0].shots.map(s => s.side), [0, 1, 0]);
assert.ok(rallies[0].shots.every(s => s.land));
assert.strictEqual(A.judge(rallies[0], 'A', true).winner, 'A');

console.log('all tests passed');
