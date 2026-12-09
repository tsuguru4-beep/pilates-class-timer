import * as T from './timecalc.js';
import {
  loadData, saveData, loadRun, saveRun, loadSettings, saveSettings,
  parseImport, normalizeClass, newClass, uid,
} from './store.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- チェック用の時計ずらし（URLに ?debug をつけたときだけ） ----
const DEBUG = new URLSearchParams(location.search).has('debug');
const KEY_OFFSET = 'pilatesTimer.debugOffset';
let clockOffset = DEBUG ? Number(localStorage.getItem(KEY_OFFSET) || 0) : 0;
const now = () => Date.now() + clockOffset;

// ---- 状態 ----
const boot = loadData();
let data = boot.data;
let settings = loadSettings();
let flat = [];
let run;

const currentClass = () => data.classes.find((c) => c.id === data.current) || data.classes[0];

function refreshFlat() {
  flat = T.flatten(currentClass());
}

function loadRunForCurrent() {
  refreshFlat();
  const saved = loadRun();
  if (saved && saved.v === 1 && saved.classId === currentClass().id && Array.isArray(saved.spent)) {
    run = T.fitRun(saved, flat.length);
  } else {
    run = T.newRun(currentClass().id, flat.length);
  }
}

function setRun(next) {
  if (next === run) return;
  const prevIdx = run.idx;
  const prevStatus = run.status;
  run = next;
  saveRun(run);
  if (run.idx !== prevIdx && run.status !== 'idle') beep('switch');
  if (prevStatus !== run.status) updateWakeLock();
  timeUpFired = isOver();
  renderRunStatic();
  renderRunTick();
}

function commitData() {
  saveData(data);
}

// ---- 音（Web Audio。iPhoneの消音スイッチがオンだと鳴りません） ----
let audioCtx = null;
function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!audioCtx) audioCtx = new AC();
  if (audioCtx.state === 'suspended') audioCtx.resume();
}
function beep(kind) {
  if (!settings.sound || !audioCtx) return;
  const t0 = audioCtx.currentTime + 0.01;
  const tones = kind === 'timeup' ? [[880, 0], [1175, 0.2]] : [[660, 0]];
  for (const [freq, at] of tones) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0 + at);
    g.gain.exponentialRampToValueAtTime(kind === 'timeup' ? 0.3 : 0.15, t0 + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.45);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + at);
    o.stop(t0 + at + 0.5);
  }
}
let timeUpFired = false;
function isOver() {
  const p = T.itemProgress(run, flat, now());
  return !!p && p.remainMs < 0;
}

// ---- 画面を消さない（Screen Wake Lock。使えない環境では何もしない） ----
let wakeLock = null;
async function updateWakeLock() {
  const want = run.status === 'running' && document.visibilityState === 'visible';
  try {
    if (want && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null;
  }
}

// ---- 画面の明るさ（明るい / 暗い / 端末に合わせる） ----
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = settings.theme === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : settings.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#1d1220' : '#fbf6f2');
}

// ---- 2回押しで実行 ----
function twoTap(btn, armedText, action) {
  if (btn.dataset.armed) {
    clearTimeout(Number(btn.dataset.timer));
    disarm(btn);
    action();
    return;
  }
  btn.dataset.orig = btn.textContent;
  btn.dataset.armed = '1';
  btn.textContent = armedText;
  btn.classList.add('armed');
  btn.dataset.timer = String(setTimeout(() => disarm(btn), 3000));
}
function disarm(btn) {
  if (!btn.dataset.armed) return;
  delete btn.dataset.armed;
  btn.textContent = btn.dataset.orig;
  btn.classList.remove('armed');
}

// =====================================================================
// 進行画面
// =====================================================================
const SECTION_COLORS = ['#c58fbf', '#f2a96b', '#86b8a8', '#a9a3dc', '#dc9a9a', '#cfb46e', '#7fb0d6'];
const secColor = (si) => SECTION_COLORS[si % SECTION_COLORS.length];
/** 呼吸数は空や0なら表示しない */
const hasBreath = (b) => b !== '' && b != null && Number(b) !== 0;

function renderClassSelect(sel) {
  sel.innerHTML = data.classes.map((c) =>
    `<option value="${esc(c.id)}"${c.id === data.current ? ' selected' : ''}>${esc(c.name || '（名前なし）')}</option>`).join('');
}

function renderRunStatic() {
  const cls = currentClass();
  const sel = $('#r-class');
  renderClassSelect(sel);
  sel.disabled = run.status === 'running' || run.status === 'paused';
  $('#r-target').textContent = T.fmtSec(cls.target * 60);

  const item = flat[run.idx];
  const card = $('#r-card');
  if (!item) {
    $('#r-sec').textContent = '';
    $('#r-name').textContent = '項目がありません';
    $('#r-breath').textContent = '';
    $('#r-memo').textContent = '「構成の編集」で項目を追加してください';
    $('#r-next').textContent = '';
  } else {
    $('#r-sec').textContent = item.section;
    $('#r-sec').style.setProperty('--sec', secColor(item.si));
    $('#r-name').textContent = item.n || '（項目名なし）';
    $('#r-breath').textContent = hasBreath(item.b) ? `${item.b}呼吸` : '';
    $('#r-memo').textContent = item.c || '';
    card.classList.toggle('has-memo', !!item.c);
    const nx = flat[run.idx + 1];
    $('#r-next').innerHTML = run.status === 'finished'
      ? 'クラス終了。おつかれさまでした'
      : nx ? `次：<b>${esc(nx.n || '（項目名なし）')}</b>（${T.fmtSec(nx.dur)}）`
      : '次：<b>おわり</b>';
  }

  // ボタン
  const main = $('#b-main');
  main.textContent = { idle: '開始', running: '一時停止', paused: '再開', finished: '終了しました' }[run.status];
  main.disabled = run.status === 'finished' || flat.length === 0;
  main.classList.toggle('is-running', run.status === 'running');
  $('#b-prev').disabled = run.status === 'finished' || run.idx === 0;
  const last = run.idx >= flat.length - 1;
  $('#b-next').disabled = run.status === 'finished' || flat.length === 0 || (last && run.status === 'idle');
  $('#b-next').textContent = last && run.status !== 'idle' ? '終了 ■' : '次へ ▶︎';
  $('#o-sound').checked = !!settings.sound;
  document.body.dataset.status = run.status;

  renderTimeline(cls);
  renderList(cls);
}

function renderTimeline() {
  const total = T.totalSec(flat) || 1;
  $('#tl-bar').innerHTML = flat.map((it, i) =>
    `<div class="tl-seg${i === run.idx ? ' cur' : ''}${i % 2 ? ' alt' : ''}" style="flex-grow:${it.dur || 0.0001};--c:${secColor(it.si)}"></div>`).join('');
  // セクション名：セクションの範囲に置く
  const secs = [];
  for (const it of flat) {
    const last = secs[secs.length - 1];
    if (last && last.si === it.si) last.end = it.start + it.dur;
    else secs.push({ si: it.si, name: it.section, start: it.start, end: it.start + it.dur });
  }
  $('#tl-labels').innerHTML = secs.map((s) =>
    `<span style="left:${(s.start / total) * 100}%;width:${((s.end - s.start) / total) * 100}%;--c:${secColor(s.si)}">${esc(s.name)}</span>`).join('');
}

function renderList(cls) {
  const finished = run.status === 'finished';
  $('#r-list-head').textContent = finished ? '振り返り：実際にかかった時間（予定との差）' : '全項目（予定開始）';
  let html = '';
  let prevSi = -1;
  flat.forEach((it, i) => {
    if (it.si !== prevSi) {
      const secTotal = flat.filter((x) => x.si === it.si).reduce((a, x) => a + x.dur, 0);
      html += `<li class="li-sec" style="--c:${secColor(it.si)}"><span>${esc(it.section || '（セクション名なし）')}</span><span class="num">${T.fmtSec(secTotal)}</span></li>`;
      prevSi = it.si;
    }
    const cls2 = [
      'li-item',
      i === run.idx && !finished ? 'cur' : '',
      !finished && i < run.idx ? 'done' : '',
      finished && !run.visited[i] ? 'skipped' : '',
    ].join(' ');
    let right = `<span class="li-dur num">${T.fmtSec(it.dur)}</span>`;
    if (finished) {
      if (run.visited[i]) {
        const diff = run.spent[i] - it.dur * 1000;
        const kind = Math.abs(diff) < 1000 ? 'same' : diff > 0 ? 'late' : 'early';
        right = `<span class="li-actual num">${T.fmtElapsed(run.spent[i])}<small class="${kind}">（${T.fmtDiff(diff)}）</small></span>`;
      } else {
        right = '<span class="li-actual">未実施</span>';
      }
    }
    html += `<li class="${cls2}" data-idx="${i}" style="--c:${secColor(it.si)}">
      <span class="li-time num">${T.fmtSec(it.start)}<small>${esc(T.clockAt(cls.start, it.start))}</small></span>
      <span class="li-name">${esc(it.n || '（項目名なし）')}${hasBreath(it.b) ? `<small>${esc(it.b)}呼吸</small>` : ''}</span>
      ${right}
    </li>`;
  });
  if (finished) {
    const total = T.totalSec(flat) * 1000;
    html += `<li class="li-sum"><span>合計</span><span class="num">${T.fmtElapsed(run.accMs)}（予定 ${T.fmtSec(total / 1000)}、${T.fmtDiff(run.accMs - total)}）</span></li>`;
  }
  $('#r-list').innerHTML = html;
  if (!finished) keepCurrentInList();
}

/**
 * 一覧が独立してスクロールする画面（iPad横など）では、今の項目が見えるよう一覧の中だけを動かす。
 * スマホ縦では一覧はページの一部なので何もしない（ページ全体が動いてボタンが画面外へ行かないように）。
 */
function keepCurrentInList() {
  const list = $('#r-list');
  const cur = list.querySelector('.cur');
  if (!cur || list.scrollHeight <= list.clientHeight + 1) return;
  const lr = list.getBoundingClientRect();
  const cr = cur.getBoundingClientRect();
  if (cr.top < lr.top) list.scrollTop += cr.top - lr.top - 8;
  else if (cr.bottom > lr.bottom) list.scrollTop += cr.bottom - lr.bottom + 8;
}

function renderRunTick() {
  const t = now();
  const p = T.itemProgress(run, flat, t);
  const e = T.elapsedMs(run, t);
  const total = T.totalSec(flat);

  $('#r-now').textContent = T.fmtTimeOfDay(t);
  if (run.status === 'finished') {
    $('#r-eta-label').textContent = '終了';
    $('#r-eta').textContent = run.finishedAt ? T.fmtTimeOfDay(run.finishedAt) : '--:--';
  } else {
    $('#r-eta-label').textContent = '終了見込み';
    $('#r-eta').textContent = T.fmtTimeOfDay(t + T.remainingPlanMs(run, flat, t));
  }
  $('#r-elapsed').textContent = T.fmtElapsed(e);

  // 予定との差
  const delta = $('#r-delta');
  if (run.status === 'idle') {
    delta.textContent = '開始前';
    delta.dataset.kind = 'idle';
  } else if (run.status === 'finished') {
    delta.textContent = `終了・${finishLabel(run.accMs - total * 1000)}`;
    delta.dataset.kind = 'idle';
  } else {
    const lab = T.deltaLabel(T.scheduleDeltaMs(run, flat, t));
    delta.textContent = (run.status === 'paused' ? '一時停止中・' : '') + lab.text;
    delta.dataset.kind = lab.kind;
  }

  // 今の項目
  const card = $('#r-card');
  if (p && run.status === 'finished') {
    $('#r-remain').textContent = T.fmtElapsed(p.itemMs);
    $('#r-remain-label').textContent = '実施';
    $('#r-prog').style.width = '100%';
    card.dataset.state = '';
  } else if (p) {
    const r = T.fmtRemain(p.remainMs);
    $('#r-remain').textContent = r.text;
    $('#r-remain-label').textContent = r.over ? '超過' : '残り';
    const ratio = p.item.dur > 0 ? Math.min(1, p.itemMs / (p.item.dur * 1000)) : 1;
    $('#r-prog').style.width = `${ratio * 100}%`;
    const active = run.status === 'running' || run.status === 'paused';
    card.dataset.state = !active ? '' : r.over ? 'over' : p.remainMs <= T.WARN_MS ? 'warn' : '';
    // 予定時間に達したら音
    if (run.status === 'running') {
      if (r.over && !timeUpFired) { timeUpFired = true; beep('timeup'); }
      if (!r.over) timeUpFired = false;
    }
  } else {
    $('#r-remain').textContent = '0:00';
    $('#r-prog').style.width = '0%';
    card.dataset.state = '';
  }

  // 針
  const pos = total > 0 ? Math.min(1, e / (total * 1000)) : 0;
  $('#tl-needle').style.left = `${pos * 100}%`;

  if (DEBUG) $('#debug-offset').textContent = clockOffset ? `時計 +${T.fmtSec(clockOffset / 1000)}` : '';
}

/** 終了後：全体の実施時間と予定の差 */
function finishLabel(diffMs) {
  if (Math.abs(diffMs) < T.ON_TIME_MS) return '予定どおり';
  return `予定より${T.fmtSec(Math.round(Math.abs(diffMs) / 1000))}${diffMs > 0 ? '長い' : '短い'}`;
}

function onMain() {
  unlockAudio();
  const t = now();
  if (run.status === 'idle') setRun(T.start(run, t));
  else if (run.status === 'running') setRun(T.pause(run, t));
  else if (run.status === 'paused') setRun(T.resume(run, t));
}

function setupRun() {
  $('#b-main').addEventListener('click', onMain);
  $('#b-next').addEventListener('click', () => { unlockAudio(); setRun(T.next(run, now())); });
  $('#b-prev').addEventListener('click', () => { unlockAudio(); setRun(T.prev(run, now())); });
  $('#b-reset').addEventListener('click', (ev) => twoTap(ev.currentTarget, 'もう一度押すとリセット', () => {
    setRun(T.newRun(currentClass().id, flat.length));
  }));
  $('#r-list').addEventListener('click', (ev) => {
    const li = ev.target.closest('.li-item');
    if (!li || run.status === 'finished') return;
    unlockAudio();
    setRun(T.goTo(run, Number(li.dataset.idx), now()));
  });
  $('#o-sound').addEventListener('change', (ev) => {
    settings.sound = ev.target.checked;
    saveSettings(settings);
    if (settings.sound) { unlockAudio(); beep('switch'); }
  });
  $('#r-class').addEventListener('change', (ev) => selectClass(ev.target.value));
  $('#o-theme').value = settings.theme;
  $('#o-theme').addEventListener('change', (ev) => {
    settings.theme = ev.target.value;
    saveSettings(settings);
    applyTheme();
  });
  darkQuery.addEventListener?.('change', applyTheme);

  if (DEBUG) {
    $('#debug-tools').hidden = false;
    $('#debug-tools').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-shift]');
      if (!b) return;
      const s = Number(b.dataset.shift);
      clockOffset = s === 0 ? 0 : clockOffset + s * 1000;
      localStorage.setItem(KEY_OFFSET, String(clockOffset));
      renderRunTick();
    });
  }

  setInterval(renderRunTick, 250);
  document.addEventListener('visibilitychange', () => {
    updateWakeLock();
    if (document.visibilityState === 'visible') renderRunTick();
  });
}

/** 使うクラスを切り替える（進行中なら確認してからリセット） */
function selectClass(id) {
  if (id === data.current) return true;
  if ((run.status === 'running' || run.status === 'paused')
      && !confirm('進行中のクラスがあります。切り替えると進行状況はリセットされます。よろしいですか？')) {
    renderRunStatic();
    renderEditor();
    return false;
  }
  data.current = id;
  commitData();
  refreshFlat();
  run = T.newRun(id, flat.length);
  saveRun(run);
  updateWakeLock();
  renderRunStatic();
  renderRunTick();
  renderEditor();
  return true;
}

// =====================================================================
// 編集画面
// =====================================================================
const fmtMin = (m) => (Math.round(m * 10) / 10).toString();

function renderTotal() {
  const cls = currentClass();
  const sum = cls.sections.reduce((a, s) => a + s.items.reduce((b, it) => b + (Number(it.m) || 0), 0), 0);
  const diff = sum - (Number(cls.target) || 0);
  const kind = Math.abs(diff) < 0.01 ? 'ok' : diff > 0 ? 'over' : 'under';
  const diffText = kind === 'ok' ? 'ぴったり' : `${diff > 0 ? '+' : '−'}${fmtMin(Math.abs(diff))}分`;
  const el = $('#e-total');
  el.dataset.kind = kind;
  el.innerHTML = `合計 <b class="num">${fmtMin(sum)}分</b> / 予定 <b class="num">${fmtMin(Number(cls.target) || 0)}分</b>（${diffText}）`;
  cls.sections.forEach((s, si) => {
    const el2 = document.querySelector(`[data-sec-total="${si}"]`);
    if (el2) el2.textContent = `${fmtMin(s.items.reduce((b, it) => b + (Number(it.m) || 0), 0))}分`;
  });
}

function renderEditor() {
  const cls = currentClass();
  renderClassSelect($('#e-select'));
  $('#e-del').disabled = data.classes.length <= 1;
  $('#e-name').value = cls.name;
  $('#e-start').value = /^\d:/.test(cls.start) ? '0' + cls.start : cls.start;
  $('#e-target').value = cls.target;

  const nS = cls.sections.length;
  $('#e-sections').innerHTML = cls.sections.map((s, si) => `
    <section class="e-sec" style="--c:${secColor(si)}">
      <div class="e-sec-head">
        <input class="e-sec-name" type="text" value="${esc(s.name)}" data-si="${si}" data-field="secname" aria-label="セクション名" placeholder="セクション名">
        <span class="e-sec-total num" data-sec-total="${si}"></span>
        <div class="e-tools">
          <button type="button" data-act="sec-up" data-si="${si}" ${si === 0 ? 'disabled' : ''} aria-label="セクションを上へ">↑</button>
          <button type="button" data-act="sec-down" data-si="${si}" ${si === nS - 1 ? 'disabled' : ''} aria-label="セクションを下へ">↓</button>
          <button type="button" class="danger" data-act="sec-del" data-si="${si}">削除</button>
        </div>
      </div>
      <ol class="e-items">
        ${s.items.map((it, ii) => `
        <li class="e-item">
          <input class="e-n" type="text" value="${esc(it.n)}" data-si="${si}" data-ii="${ii}" data-field="n" placeholder="項目名" aria-label="項目名">
          <label class="e-m">分<input type="number" value="${esc(it.m)}" min="0" step="0.5" inputmode="decimal" data-si="${si}" data-ii="${ii}" data-field="m"></label>
          <label class="e-b">呼吸<input type="number" value="${esc(it.b)}" min="0" step="1" inputmode="numeric" data-si="${si}" data-ii="${ii}" data-field="b"></label>
          <textarea class="e-c" rows="1" data-si="${si}" data-ii="${ii}" data-field="c" placeholder="声かけ・メモ" aria-label="声かけ・メモ">${esc(it.c)}</textarea>
          <div class="e-tools">
            <button type="button" data-act="item-up" data-si="${si}" data-ii="${ii}" ${si === 0 && ii === 0 ? 'disabled' : ''} aria-label="項目を上へ">↑</button>
            <button type="button" data-act="item-down" data-si="${si}" data-ii="${ii}" ${si === nS - 1 && ii === s.items.length - 1 ? 'disabled' : ''} aria-label="項目を下へ">↓</button>
            <button type="button" class="danger" data-act="item-del" data-si="${si}" data-ii="${ii}">削除</button>
          </div>
        </li>`).join('')}
      </ol>
      <button type="button" class="add-item" data-act="item-add" data-si="${si}">＋ 項目を追加</button>
    </section>`).join('');
  renderTotal();
  autoGrowAll();
  $('#io-out').value = JSON.stringify(data, null, 2);
}

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight}px`;
}
function autoGrowAll() {
  document.querySelectorAll('#e-sections textarea').forEach(autoGrow);
}

/** 構成が変わったあとの共通処理 */
function afterStructureChange() {
  commitData();
  refreshFlat();
  run = T.fitRun(run, flat.length);
  saveRun(run);
  renderEditor();
  renderRunStatic();
}

function setupEditor() {
  $('#e-select').addEventListener('change', (ev) => selectClass(ev.target.value));

  $('#e-new').addEventListener('click', () => {
    const c = newClass();
    data.classes.push(c);
    commitData();
    if (!selectClass(c.id)) renderEditor();
  });
  $('#e-dup').addEventListener('click', () => {
    const src = currentClass();
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = uid();
    copy.name = `${src.name}（コピー）`;
    data.classes.splice(data.classes.indexOf(src) + 1, 0, copy);
    commitData();
    if (!selectClass(copy.id)) renderEditor();
  });
  $('#e-del').addEventListener('click', (ev) => {
    if (data.classes.length <= 1) return;
    twoTap(ev.currentTarget, 'もう一度押すと削除', () => {
      const cls = currentClass();
      const i = data.classes.indexOf(cls);
      data.classes.splice(i, 1);
      data.current = data.classes[Math.max(0, i - 1)].id;
      commitData();
      refreshFlat();
      run = T.newRun(data.current, flat.length);
      saveRun(run);
      renderEditor();
      renderRunStatic();
    });
  });

  $('#e-name').addEventListener('input', (ev) => {
    currentClass().name = ev.target.value;
    commitData();
    renderClassSelect($('#e-select'));
  });
  $('#e-start').addEventListener('input', (ev) => {
    const v = ev.target.value; // "09:30"
    if (/^\d{2}:\d{2}$/.test(v)) {
      currentClass().start = v.replace(/^0(\d)/, '$1');
      commitData();
    }
  });
  $('#e-target').addEventListener('input', (ev) => {
    const v = parseFloat(ev.target.value);
    if (Number.isFinite(v) && v > 0) {
      currentClass().target = v;
      commitData();
      renderTotal();
    }
  });

  // 項目・セクションの入力（描き直さずにデータだけ更新して、入力中のカーソルを保つ）
  const secs = $('#e-sections');
  secs.addEventListener('input', (ev) => {
    const el = ev.target;
    const f = el.dataset.field;
    if (!f) return;
    const s = currentClass().sections[Number(el.dataset.si)];
    if (!s) return;
    if (f === 'secname') {
      s.name = el.value;
    } else {
      const it = s.items[Number(el.dataset.ii)];
      if (!it) return;
      if (f === 'n') it.n = el.value;
      else if (f === 'c') { it.c = el.value; autoGrow(el); }
      else if (f === 'm') {
        const v = parseFloat(el.value);
        it.m = Number.isFinite(v) && v >= 0 ? v : 0;
      } else if (f === 'b') {
        const v = parseFloat(el.value);
        it.b = el.value === '' || !Number.isFinite(v) ? '' : v;
      }
    }
    commitData();
    if (f === 'm') renderTotal();
  });
  // 入力欄から離れたら進行画面にも反映
  secs.addEventListener('change', () => {
    refreshFlat();
    run = T.fitRun(run, flat.length);
    renderRunStatic();
  });

  secs.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const cls = currentClass();
    const si = Number(b.dataset.si);
    const ii = Number(b.dataset.ii);
    const S = cls.sections;
    switch (b.dataset.act) {
      case 'sec-up': if (si > 0) [S[si - 1], S[si]] = [S[si], S[si - 1]]; break;
      case 'sec-down': if (si < S.length - 1) [S[si + 1], S[si]] = [S[si], S[si + 1]]; break;
      case 'sec-del':
        twoTap(b, 'もう一度で削除', () => { S.splice(si, 1); afterStructureChange(); });
        return;
      case 'item-add': S[si].items.push({ n: '', m: 1, b: '', c: '' }); break;
      case 'item-up': {
        const items = S[si].items;
        if (ii > 0) [items[ii - 1], items[ii]] = [items[ii], items[ii - 1]];
        else if (si > 0) S[si - 1].items.push(items.shift()); // 前のセクションの末尾へ
        break;
      }
      case 'item-down': {
        const items = S[si].items;
        if (ii < items.length - 1) [items[ii + 1], items[ii]] = [items[ii], items[ii + 1]];
        else if (si < S.length - 1) S[si + 1].items.unshift(items.pop()); // 次のセクションの先頭へ
        break;
      }
      case 'item-del':
        twoTap(b, 'もう一度', () => { S[si].items.splice(ii, 1); afterStructureChange(); });
        return;
      default: return;
    }
    afterStructureChange();
    if (b.dataset.act === 'item-add') {
      const inputs = document.querySelectorAll(`.e-n[data-si="${si}"]`);
      inputs[inputs.length - 1]?.focus();
    }
  });

  $('#e-add-sec').addEventListener('click', () => {
    currentClass().sections.push({ name: '新しいセクション', items: [{ n: '', m: 1, b: '', c: '' }] });
    afterStructureChange();
    const names = document.querySelectorAll('.e-sec-name');
    names[names.length - 1]?.select();
  });

  // JSON
  const msg = (text, ok) => { const m = $('#io-msg'); m.textContent = text; m.dataset.ok = ok ? '1' : ''; };
  $('#io-copy').addEventListener('click', async () => {
    const text = JSON.stringify(data, null, 2);
    $('#io-out').value = text;
    try {
      await navigator.clipboard.writeText(text);
      msg('コピーしました', true);
    } catch {
      const ta = $('#io-out');
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand && document.execCommand('copy');
      msg(ok ? 'コピーしました' : '下の欄を長押しして「すべてを選択」→「コピー」してください', ok);
    }
  });
  $('#io-replace').addEventListener('click', (ev) => {
    let parsed;
    try { parsed = parseImport($('#io-in').value); } catch (e) { msg(e.message, false); return; }
    twoTap(ev.currentTarget, 'もう一度押すと置き換え', () => {
      data = parsed;
      commitData();
      refreshFlat();
      run = T.newRun(data.current, flat.length);
      saveRun(run);
      $('#io-in').value = '';
      renderEditor();
      renderRunStatic();
      msg(`${data.classes.length}件のクラスを読み込みました（全体を置き換え）`, true);
    });
  });
  $('#io-append').addEventListener('click', () => {
    let parsed;
    try { parsed = parseImport($('#io-in').value); } catch (e) { msg(e.message, false); return; }
    const used = new Set(data.classes.map((c) => c.id));
    const added = parsed.classes.map((c) => normalizeClass(c, used));
    data.classes.push(...added);
    commitData();
    $('#io-in').value = '';
    renderEditor();
    renderRunStatic();
    msg(`${added.length}件のクラスを追加しました（上の一覧から選べます）`, true);
  });
}

// =====================================================================
// 画面切り替え
// =====================================================================
function showView(name) {
  const v = name === 'edit' ? 'edit' : 'run';
  $('#view-run').hidden = v !== 'run';
  $('#view-edit').hidden = v !== 'edit';
  document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.view === v)));
  document.body.dataset.view = v;
  if (v === 'run') { renderRunStatic(); renderRunTick(); } else renderEditor();
}

function init() {
  applyTheme();
  // 新しい組み込みクラスが足されたら、それを選択中にする（クラスの進行中・一時停止中は切り替えない）
  if (boot.added.length) {
    const saved = loadRun();
    const busy = saved && (saved.status === 'running' || saved.status === 'paused');
    if (!busy) {
      data.current = boot.added[boot.added.length - 1];
      commitData();
    }
  }
  loadRunForCurrent();
  timeUpFired = isOver();
  setupRun();
  setupEditor();
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    history.replaceState(null, '', `#${t.dataset.view}`);
    showView(t.dataset.view);
  }));
  showView(location.hash.slice(1));
  updateWakeLock();

  setupUpdates();
}

/**
 * アプリの更新：開いたとき・別のアプリから戻ったときに sw.js の更新を確認し、
 * 新しい版が入ったら（クラスの進行中・一時停止中でなければ）読み込み直す。
 */
function setupUpdates() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const hadController = !!navigator.serviceWorker.controller; // はじめての訪問では読み込み直さない
  let pendingReload = false;
  const reloadIfIdle = () => {
    if (run.status === 'running' || run.status === 'paused') { pendingReload = true; return; }
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) reloadIfIdle();
  });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      reg.update().catch(() => {});
      if (pendingReload) reloadIfIdle();
    });
  }).catch((e) => console.warn('SW登録に失敗', e));
}

init();
