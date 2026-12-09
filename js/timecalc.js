// 時間計算（DOMに依存しない純粋関数）。テストは tests/timecalc.test.js
//
// 進行状態 run の形:
// {
//   v: 1, classId,
//   status: 'idle' | 'running' | 'paused' | 'finished',
//   accMs:      一時停止までに積み上がった経過時間(ms)
//   resumedAt:  最後に開始/再開した時刻(epoch ms)。running のときだけ値がある
//   idx:        今の項目の番号（全セクションを通した通し番号）
//   enterAt:    今の項目に入ったときの経過時間(ms)
//   spent[i]:   項目 i で（今回の滞在より前に）使った時間(ms)の合計
//   visited[i]: 項目 i を一度でも実施したか
//   finishedAt: 終了した時刻(epoch ms)
// }
// 経過時間 = accMs + (running なら now − resumedAt)。時刻の差から毎回出すので、
// 画面を閉じたり再読み込みしたりしても続きから正しく数えられる。

export const ON_TIME_MS = 30 * 1000; // これ未満の差は「予定どおり」
export const WARN_MS = 20 * 1000; // 残りがこれ以下で枠の色を変える

/** クラスの全項目を1列に並べ、予定開始時間(秒)と長さ(秒)をつける */
export function flatten(cls) {
  const out = [];
  let t = 0;
  (cls?.sections || []).forEach((s, si) => {
    (s.items || []).forEach((it, ii) => {
      const m = Number(it.m) || 0;
      const dur = Math.max(0, Math.round(m * 60));
      out.push({ si, ii, section: s.name || '', n: it.n || '', m, b: it.b, c: it.c || '', start: t, dur });
      t += dur;
    });
  });
  return out;
}

export const totalSec = (flat) => flat.reduce((a, x) => a + x.dur, 0);

export function newRun(classId, n) {
  return {
    v: 1, classId, status: 'idle', accMs: 0, resumedAt: null, idx: 0, enterAt: 0,
    spent: Array(n).fill(0), visited: Array(n).fill(false), finishedAt: null,
  };
}

/** 項目数が変わったとき（実行中に編集した等）に配列の長さをそろえる */
export function fitRun(run, n) {
  if (run.spent.length === n && run.visited.length === n && run.idx < Math.max(n, 1)) return run;
  const r = clone(run);
  r.spent = Array.from({ length: n }, (_, i) => run.spent[i] || 0);
  r.visited = Array.from({ length: n }, (_, i) => !!run.visited[i]);
  r.idx = Math.min(run.idx, Math.max(0, n - 1));
  return r;
}

function clone(run) {
  return { ...run, spent: [...run.spent], visited: [...run.visited] };
}

export function elapsedMs(run, now) {
  return run.accMs + (run.status === 'running' ? Math.max(0, now - run.resumedAt) : 0);
}

export function start(run, now) {
  if (run.status !== 'idle') return run;
  const r = clone(run);
  r.status = 'running';
  r.accMs = 0;
  r.resumedAt = now;
  r.enterAt = 0;
  r.visited[r.idx] = true;
  return r;
}

export function pause(run, now) {
  if (run.status !== 'running') return run;
  const r = clone(run);
  r.accMs = elapsedMs(run, now);
  r.resumedAt = null;
  r.status = 'paused';
  return r;
}

export function resume(run, now) {
  if (run.status !== 'paused') return run;
  const r = clone(run);
  r.resumedAt = now;
  r.status = 'running';
  return r;
}

/** 項目 idx へ移る。今の項目で使った時間を spent に足し込む */
export function goTo(run, idx, now) {
  if (run.status === 'finished') return run;
  const n = run.spent.length;
  if (idx < 0 || idx >= n || idx === run.idx) return run;
  const r = clone(run);
  if (run.status === 'idle') {
    r.idx = idx;
    return r;
  }
  const e = elapsedMs(run, now);
  r.spent[run.idx] += e - run.enterAt;
  r.idx = idx;
  r.enterAt = e;
  r.visited[idx] = true;
  return r;
}

export function finish(run, now) {
  if (run.status === 'idle' || run.status === 'finished') return run;
  const r = clone(run);
  const e = elapsedMs(run, now);
  r.spent[run.idx] += e - run.enterAt;
  r.enterAt = e;
  r.accMs = e;
  r.resumedAt = null;
  r.status = 'finished';
  r.finishedAt = now;
  return r;
}

/** 次へ。最後の項目なら終了 */
export function next(run, now) {
  if (run.idx >= run.spent.length - 1) return run.status === 'idle' ? run : finish(run, now);
  return goTo(run, run.idx + 1, now);
}

export const prev = (run, now) => goTo(run, run.idx - 1, now);

/** 今の項目の進み具合 */
export function itemProgress(run, flat, now) {
  const item = flat[run.idx];
  if (!item) return null;
  const e = elapsedMs(run, now);
  const spentBefore = run.spent[run.idx] || 0;
  const itemMs = run.status === 'finished' ? spentBefore
    : run.status === 'idle' ? 0
    : spentBefore + (e - run.enterAt);
  const remainMs = item.dur * 1000 - itemMs;
  return {
    item, elapsedMs: e, itemMs, remainMs,
    overMs: Math.max(0, -remainMs),
    // 実際の開始 = 入った時点 − 以前にこの項目で使った時間（戻ってきた場合も一貫させる）
    actualStartMs: run.enterAt - spentBefore,
  };
}

/**
 * 予定との差(ms)。正 = 遅れ、負 = 早い
 * （今の項目を実際に始めた経過時間 − 今の項目の予定開始時間）＋ 今の項目の超過分
 */
export function scheduleDeltaMs(run, flat, now) {
  const p = itemProgress(run, flat, now);
  if (!p) return 0;
  return (p.actualStartMs - p.item.start * 1000) + p.overMs;
}

/** 終わるまでに残っている予定時間(ms)。今の項目の残り（超過中は0）＋後ろの項目の合計 */
export function remainingPlanMs(run, flat, now) {
  const p = itemProgress(run, flat, now);
  if (!p) return 0;
  let rest = 0;
  for (let i = run.idx + 1; i < flat.length; i++) rest += flat[i].dur;
  return Math.max(0, p.remainMs) + rest * 1000;
}

// ---- 表示用の書式 ----

/** 秒 → "m:ss"（分は60を超えてもそのまま: 70:00） */
export function fmtSec(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 経過時間の表示（切り捨て） */
export const fmtElapsed = (ms) => fmtSec(Math.floor(ms / 1000));

/** カウントダウンの表示。残りは切り上げ（開始直後が 2:00、ちょうど0で 0:00）、超過は "+m:ss" */
export function fmtRemain(remainMs) {
  if (remainMs >= 0) return { over: false, text: fmtSec(Math.ceil(remainMs / 1000)) };
  return { over: true, text: '+' + fmtSec(Math.floor(-remainMs / 1000)) };
}

/** 予定との差の文言 */
export function deltaLabel(ms) {
  if (Math.abs(ms) < ON_TIME_MS) return { kind: 'ok', text: '予定どおり' };
  if (ms > 0) return { kind: 'late', text: `予定より${fmtSec(Math.round(ms / 1000))}遅れ` };
  return { kind: 'early', text: `${fmtSec(Math.round(-ms / 1000))}早い` };
}

/** 符号つきの差 "+0:15" / "-1:00" / "±0:00" */
export function fmtDiff(ms) {
  const s = Math.round(ms / 1000);
  if (s === 0) return '±0:00';
  return (s > 0 ? '+' : '-') + fmtSec(Math.abs(s));
}

/** "10:00" ＋ 秒 → "10:12" */
export function clockAt(startHHMM, offsetSec) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(startHHMM || '');
  if (!m) return '';
  const total = Math.floor((Number(m[1]) * 3600 + Number(m[2]) * 60 + offsetSec) / 60);
  const h = Math.floor(total / 60) % 24;
  return `${h}:${String(total % 60).padStart(2, '0')}`;
}

/** Date → "10:12" */
export function fmtTimeOfDay(epochMs) {
  const d = new Date(epochMs);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}
