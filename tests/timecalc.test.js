// 時間計算のテスト。  node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../js/timecalc.js';
import { readFileSync } from 'node:fs';
import { normalizeData, parseImport, addBuiltinClasses, initialSeeded } from '../js/store.js';
import { DEFAULT_DATA, BUILTIN_CLASSES } from '../js/default-data.js';

const S = 1000; // 1秒(ms)
const M = 60 * S;
const T0 = Date.UTC(2026, 0, 1, 1, 0, 0); // 適当な基準時刻

// 2分・3分・1分 の3項目
const cls = {
  id: 'x', name: 't', start: '10:00', target: 6,
  sections: [
    { name: 'A', items: [{ n: 'a1', m: 2 }, { n: 'a2', m: 3 }] },
    { name: 'B', items: [{ n: 'b1', m: 1 }] },
  ],
};
const flat = T.flatten(cls);
const fresh = () => T.newRun('x', flat.length);
/** JSON にして戻す（＝保存して再読み込みしたのと同じ） */
const reload = (run) => JSON.parse(JSON.stringify(run));

test('flatten: 予定開始時間と長さ（0.5分刻み）', () => {
  assert.deepEqual(flat.map((x) => [x.start, x.dur]), [[0, 120], [120, 180], [300, 60]]);
  const half = T.flatten({ sections: [{ items: [{ m: 1.5 }, { m: 0.5 }] }] });
  assert.deepEqual(half.map((x) => [x.start, x.dur]), [[0, 90], [90, 30]]);
});

test('初期データの合計は70分', () => {
  const f = T.flatten(DEFAULT_DATA.classes[0]);
  assert.equal(T.totalSec(f), 70 * 60);
  assert.equal(f.length, 24);
});

// ---- 組み込みクラス（jiku-class-v2.json） ----
const V2_FILE = JSON.parse(readFileSync(new URL('../jiku-class-v2.json', import.meta.url), 'utf8'));
const V2 = V2_FILE.classes[0];

test('初期データ：既存クラスを残し、新しいクラスを追加して選択中にする', () => {
  assert.deepEqual(DEFAULT_DATA.classes.map((c) => c.id), ['c1', 'jiku-v2']);
  assert.equal(DEFAULT_DATA.current, 'jiku-v2');
  // jiku-class-v2.json と中身が同じ（写し間違いがない）
  assert.deepEqual(DEFAULT_DATA.classes[1], V2);
  assert.equal(T.totalSec(T.flatten(V2)), 70 * 60);
});

const oldUserData = () => normalizeData({
  current: 'c1',
  classes: [JSON.parse(JSON.stringify(DEFAULT_DATA.classes[0])), { id: 'my', name: '自作', sections: [] }],
});

test('古いデータの端末：新しいクラスが末尾に追加され、自作クラスも残る', () => {
  const r = addBuiltinClasses(oldUserData(), initialSeeded());
  assert.deepEqual(r.data.classes.map((c) => c.id), ['c1', 'my', 'jiku-v2']);
  assert.deepEqual(r.added, ['jiku-v2']);
  assert.deepEqual(r.data.classes[2], V2);
  assert.deepEqual(r.seeded.sort(), ['c1', 'jiku-v2']);
});

test('古いデータの端末：c1 を消していても c1 は復活しない', () => {
  const d = oldUserData();
  d.classes = d.classes.filter((c) => c.id !== 'c1');
  const r = addBuiltinClasses(d, initialSeeded());
  assert.deepEqual(r.data.classes.map((c) => c.id), ['my', 'jiku-v2']);
});

test('同じidのクラスがすでにあれば重複させない（中身も上書きしない）', () => {
  const d = oldUserData();
  d.classes.push({ ...JSON.parse(JSON.stringify(V2)), name: '自分で直した版' });
  const r = addBuiltinClasses(d, initialSeeded());
  assert.equal(r.data.classes.filter((c) => c.id === 'jiku-v2').length, 1);
  assert.equal(r.data.classes.find((c) => c.id === 'jiku-v2').name, '自分で直した版');
  assert.deepEqual(r.added, []);
});

test('一度足したクラスは、消しても次に開いたとき復活しない', () => {
  const r1 = addBuiltinClasses(oldUserData(), initialSeeded());
  const d = { ...r1.data, classes: r1.data.classes.filter((c) => c.id !== 'jiku-v2') };
  const r2 = addBuiltinClasses(d, r1.seeded);
  assert.deepEqual(r2.added, []);
  assert.ok(!r2.data.classes.some((c) => c.id === 'jiku-v2'));
});

test('2回目以降に開いても増えない', () => {
  const r1 = addBuiltinClasses(oldUserData(), initialSeeded());
  const r2 = addBuiltinClasses(r1.data, r1.seeded);
  assert.equal(r2.data.classes.length, r1.data.classes.length);
});

test('組み込みクラスは id が重ならない', () => {
  const ids = BUILTIN_CLASSES.map((b) => b.cls.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('jiku-class-v2.json を貼り付けて読み込める（形式そのまま）', () => {
  const d = parseImport(readFileSync(new URL('../jiku-class-v2.json', import.meta.url), 'utf8'));
  assert.deepEqual(d, V2_FILE);
});

test('一時停止をはさんだ経過時間', () => {
  let r = T.start(fresh(), T0);
  assert.equal(T.elapsedMs(r, T0 + 60 * S), 60 * S);
  r = T.pause(r, T0 + 60 * S);
  // 止まっている間は増えない
  assert.equal(T.elapsedMs(r, T0 + 10 * M), 60 * S);
  r = T.resume(r, T0 + 120 * S); // 60秒止めていた
  assert.equal(T.elapsedMs(r, T0 + 150 * S), 90 * S);
  // 2回目の一時停止
  r = T.pause(r, T0 + 200 * S); // 経過 140秒
  r = T.resume(r, T0 + 500 * S);
  assert.equal(T.elapsedMs(r, T0 + 510 * S), 150 * S);
});

test('一時停止中は項目の残り時間も止まる', () => {
  let r = T.start(fresh(), T0);
  r = T.pause(r, T0 + 30 * S);
  const p = T.itemProgress(r, flat, T0 + 5 * M);
  assert.equal(p.remainMs, 90 * S);
});

test('予定との差：遅れ', () => {
  let r = T.start(fresh(), T0);
  r = T.next(r, T0 + 150 * S); // 2:00の予定を2:30まで → 30秒遅れで a2 を開始
  const t = T0 + 160 * S;
  assert.equal(T.scheduleDeltaMs(r, flat, t), 30 * S);
  assert.deepEqual(T.deltaLabel(T.scheduleDeltaMs(r, flat, t)), { kind: 'late', text: '予定より0:30遅れ' });
  // a2（3分）を 3:30 続けると、超過30秒が足されて 1:00 遅れ
  const t2 = T0 + (150 + 210) * S;
  assert.equal(T.scheduleDeltaMs(r, flat, t2), 60 * S);
  assert.equal(T.deltaLabel(T.scheduleDeltaMs(r, flat, t2)).text, '予定より1:00遅れ');
  // 超過表示
  assert.deepEqual(T.fmtRemain(T.itemProgress(r, flat, t2).remainMs), { over: true, text: '+0:30' });
});

test('予定との差：早い', () => {
  let r = T.start(fresh(), T0);
  r = T.next(r, T0 + 60 * S); // 2分の予定を1分で切り上げ
  const d = T.scheduleDeltaMs(r, flat, T0 + 70 * S);
  assert.equal(d, -60 * S);
  assert.deepEqual(T.deltaLabel(d), { kind: 'early', text: '1:00早い' });
  assert.equal(T.deltaLabel(-40 * S).text, '0:40早い');
  assert.equal(T.deltaLabel(80 * S).text, '予定より1:20遅れ');
});

test('予定との差：30秒未満は予定どおり、30秒ちょうどは遅れ', () => {
  assert.equal(T.deltaLabel(29.9 * S).kind, 'ok');
  assert.equal(T.deltaLabel(-29.9 * S).kind, 'ok');
  assert.equal(T.deltaLabel(30 * S).kind, 'late');
  assert.equal(T.deltaLabel(-30 * S).kind, 'early');
  let r = T.start(fresh(), T0);
  r = T.next(r, T0 + 140 * S); // 20秒遅れ
  assert.equal(T.deltaLabel(T.scheduleDeltaMs(r, flat, T0 + 141 * S)).text, '予定どおり');
});

test('予定より超過していなければ、項目内で時間が進んでも差は変わらない', () => {
  let r = T.start(fresh(), T0);
  r = T.next(r, T0 + 150 * S);
  assert.equal(T.scheduleDeltaMs(r, flat, T0 + 151 * S), T.scheduleDeltaMs(r, flat, T0 + 320 * S));
});

test('一時停止をはさんでも予定との差は経過時間ベース', () => {
  let r = T.start(fresh(), T0);
  r = T.pause(r, T0 + 60 * S);
  r = T.resume(r, T0 + 10 * M); // 9分止めた
  r = T.next(r, T0 + 10 * M + 60 * S); // 経過 2:00 で次へ → ちょうど予定どおり
  assert.equal(T.scheduleDeltaMs(r, flat, T0 + 10 * M + 70 * S), 0);
});

test('再読み込み後の再開（動作中）', () => {
  let r = T.start(fresh(), T0);
  r = T.next(r, T0 + 150 * S);
  const saved = reload(r);
  // 閉じていた間も時間は進んでいる
  const t = T0 + 200 * S;
  assert.equal(T.elapsedMs(saved, t), 200 * S);
  assert.deepEqual(T.itemProgress(saved, flat, t), T.itemProgress(r, flat, t));
  assert.equal(T.scheduleDeltaMs(saved, flat, t), 30 * S);
  // 続けて操作できる
  const r2 = T.next(saved, T0 + 330 * S);
  assert.equal(r2.idx, 2);
  assert.equal(r2.spent[1], 180 * S);
});

test('再読み込み後の再開（一時停止中）', () => {
  let r = T.start(fresh(), T0);
  r = T.pause(r, T0 + 45 * S);
  const saved = reload(r);
  assert.equal(T.elapsedMs(saved, T0 + 60 * M), 45 * S);
  const r2 = T.resume(saved, T0 + 60 * M);
  assert.equal(T.elapsedMs(r2, T0 + 60 * M + 15 * S), 60 * S);
});

test('前の項目に戻ると、その項目で使った時間に足される', () => {
  let r = T.start(fresh(), T0);
  r = T.next(r, T0 + 100 * S); // a1: 100秒
  r = T.prev(r, T0 + 130 * S); // a2: 30秒 → a1へ戻る
  const p = T.itemProgress(r, flat, T0 + 140 * S);
  assert.equal(p.itemMs, 110 * S); // 100 + 10
  assert.equal(p.remainMs, 10 * S);
  // 実際の開始 = 130 − 100 = 30秒 → 予定0秒より30秒遅れ
  assert.equal(T.scheduleDeltaMs(r, flat, T0 + 140 * S), 30 * S);
});

test('終了：項目ごとの実績の合計＝経過時間、終了後は時間が止まる', () => {
  let r = T.start(fresh(), T0);
  r = T.next(r, T0 + 130 * S);
  r = T.pause(r, T0 + 200 * S);
  r = T.resume(r, T0 + 260 * S);
  r = T.next(r, T0 + 400 * S); // a2: 70 + 140 = 210秒
  r = T.next(r, T0 + 470 * S); // b1: 70秒 → 最後なので終了
  assert.equal(r.status, 'finished');
  assert.deepEqual(r.spent, [130 * S, 210 * S, 70 * S]);
  assert.equal(r.spent.reduce((a, b) => a + b, 0), r.accMs);
  assert.equal(T.elapsedMs(r, T0 + 99 * M), 410 * S);
  assert.equal(T.next(r, T0 + 99 * M), r); // 終了後は動かない
  assert.equal(T.fmtDiff(r.spent[1] - flat[1].dur * S), '+0:30');
});

test('項目を飛ばした場合は未実施のまま', () => {
  let r = T.start(fresh(), T0);
  r = T.goTo(r, 2, T0 + 60 * S);
  r = T.next(r, T0 + 120 * S);
  assert.deepEqual(r.visited, [true, false, true]);
  assert.deepEqual(r.spent, [60 * S, 0, 60 * S]);
});

test('開始前に項目を選んでから開始', () => {
  let r = T.goTo(fresh(), 1, T0);
  assert.equal(r.status, 'idle');
  r = T.start(r, T0);
  assert.equal(r.idx, 1);
  // 予定開始 2:00 の項目を 0:00 に始めた → 2:00早い
  assert.equal(T.deltaLabel(T.scheduleDeltaMs(r, flat, T0 + S)).text, '2:00早い');
});

test('カウントダウン表示：始めは切り上げ、ちょうど0は0:00、超えたら+', () => {
  assert.deepEqual(T.fmtRemain(120 * S), { over: false, text: '2:00' });
  assert.deepEqual(T.fmtRemain(119.2 * S), { over: false, text: '2:00' });
  assert.deepEqual(T.fmtRemain(0), { over: false, text: '0:00' });
  assert.deepEqual(T.fmtRemain(-23.5 * S), { over: true, text: '+0:23' });
  assert.equal(T.fmtElapsed(70 * M), '70:00');
  assert.equal(T.fmtElapsed(23 * M + 41.9 * S), '23:41');
});

test('終了見込み：残りの予定時間', () => {
  let r = T.start(fresh(), T0);
  assert.equal(T.remainingPlanMs(r, flat, T0 + 30 * S), (90 + 180 + 60) * S);
  // 超過中は今の項目の残りを0とみなす
  assert.equal(T.remainingPlanMs(r, flat, T0 + 150 * S), (180 + 60) * S);
});

test('時刻の計算', () => {
  assert.equal(T.clockAt('10:00', 150), '10:02');
  assert.equal(T.clockAt('9:45', 30 * 60), '10:15');
  assert.equal(T.clockAt('23:50', 20 * 60), '0:10');
});

test('項目数が変わったら配列の長さをそろえる', () => {
  let r = T.start(fresh(), T0);
  r = T.goTo(r, 2, T0 + 10 * S);
  const f = T.fitRun(r, 2);
  assert.equal(f.spent.length, 2);
  assert.equal(f.idx, 1);
});

test('JSONの読み込み：指定の形式をそのまま受け付け、形を変えない', () => {
  const src = JSON.parse(JSON.stringify(DEFAULT_DATA));
  const d = parseImport(JSON.stringify(src));
  assert.deepEqual(d, src);
});

test('JSONの読み込み：足りない値を補う・誤りを伝える', () => {
  const d = normalizeData({ classes: [{ name: 'x', sections: [{ name: 's', items: [{ n: 'a', m: '1.5' }] }] }] });
  assert.equal(d.classes[0].sections[0].items[0].m, 1.5);
  assert.equal(d.classes[0].start, '10:00');
  assert.ok(d.classes[0].id);
  assert.equal(d.current, d.classes[0].id);
  assert.throws(() => parseImport('{'), /JSONとして読めません/);
  assert.throws(() => parseImport('{"foo":1}'), /classes/);
  // 同じIDが重なったら付け直す
  const dup = normalizeData({ classes: [{ id: 'a', sections: [] }, { id: 'a', sections: [] }] });
  assert.notEqual(dup.classes[0].id, dup.classes[1].id);
});
