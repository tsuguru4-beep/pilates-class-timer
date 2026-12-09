// 端末内保存（localStorage）と、JSONの読み込み・形式チェック
import { DEFAULT_DATA, BUILTIN_CLASSES } from './default-data.js';

const KEY_DATA = 'pilatesTimer.data.v1';
const KEY_SEEDED = 'pilatesTimer.builtinSeeded.v1'; // この端末にすでに足した組み込みクラスのid
const KEY_RUN = 'pilatesTimer.run.v1';
const KEY_SETTINGS = 'pilatesTimer.settings.v1';

export function uid() {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

const deepCopy = (o) => JSON.parse(JSON.stringify(o));

function readJSON(key) {
  try {
    const s = localStorage.getItem(key);
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn('保存に失敗しました', e);
    return false;
  }
}

// ---- 形式チェック（元の形は変えず、足りない所だけ補う。知らない項目はそのまま残す） ----

function toNum(v, fallback) {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : fallback;
}

function normalizeItem(it) {
  const o = it && typeof it === 'object' ? it : {};
  return { ...o, n: String(o.n ?? ''), m: Math.max(0, toNum(o.m, 0)), b: o.b ?? '', c: String(o.c ?? '') };
}

function normalizeSection(s) {
  const o = s && typeof s === 'object' ? s : {};
  return { ...o, name: String(o.name ?? ''), items: (Array.isArray(o.items) ? o.items : []).map(normalizeItem) };
}

export function normalizeClass(c, usedIds = new Set()) {
  if (!c || typeof c !== 'object') throw new Error('クラスの形式が正しくありません');
  const sections = (Array.isArray(c.sections) ? c.sections : []).map(normalizeSection);
  let id = c.id != null && String(c.id) !== '' ? String(c.id) : uid();
  while (usedIds.has(id)) id = uid();
  usedIds.add(id);
  const sum = sections.reduce((a, s) => a + s.items.reduce((b, it) => b + it.m, 0), 0);
  return {
    ...c,
    id,
    name: String(c.name ?? '名前のないクラス'),
    start: /^\d{1,2}:\d{2}$/.test(c.start || '') ? c.start : '10:00',
    target: toNum(c.target, 0) > 0 ? toNum(c.target, 0) : Math.round(sum) || 60,
    sections,
  };
}

/**
 * { current, classes:[...] } を基本に、クラス配列だけ・クラス1件だけの貼り付けも受け付ける。
 * 不正なら Error を投げる。
 */
export function normalizeData(d) {
  if (Array.isArray(d)) d = { classes: d };
  else if (d && typeof d === 'object' && !d.classes && Array.isArray(d.sections)) d = { current: d.id, classes: [d] };
  if (!d || typeof d !== 'object' || !Array.isArray(d.classes)) {
    throw new Error('"classes" が見つかりません。書き出したJSONをそのまま貼り付けてください');
  }
  if (d.classes.length === 0) throw new Error('クラスが1つもありません');
  const used = new Set();
  const classes = d.classes.map((c) => normalizeClass(c, used));
  const current = classes.some((c) => c.id === String(d.current)) ? String(d.current) : classes[0].id;
  return { current, classes };
}

export function parseImport(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    throw new Error('JSONとして読めませんでした（' + e.message + '）');
  }
  return normalizeData(obj);
}

export function defaultData() {
  return normalizeData(deepCopy(DEFAULT_DATA));
}

export function newClass() {
  return {
    id: uid(), name: '新しいクラス', start: '10:00', target: 60,
    sections: [{ name: 'ウォーミングアップ', items: [{ n: '', m: 1, b: '', c: '' }] }],
  };
}

/**
 * 組み込みクラスのうち、まだこの端末に足していないものをクラス一覧の末尾に足す（純粋関数）。
 * - 同じ id のクラスがすでにあれば足さない（重複させない）
 * - 一度足した（または足す必要がなかった）クラスは seeded に記録し、使う人が消しても二度と足さない
 * @returns {{ data, seeded: string[], added: string[] }}
 */
export function addBuiltinClasses(data, seededIds) {
  const have = new Set(data.classes.map((c) => c.id));
  const seeded = new Set(seededIds);
  const classes = [...data.classes];
  const added = [];
  for (const { cls } of BUILTIN_CLASSES) {
    if (seeded.has(cls.id)) continue;
    seeded.add(cls.id);
    if (have.has(cls.id)) continue;
    const c = normalizeClass(deepCopy(cls), have);
    classes.push(c);
    added.push(c.id);
  }
  return { data: { ...data, classes }, seeded: [...seeded], added };
}

/** 記録がない端末（組み込みクラスの仕組みより前から使っている端末）は、最初の版のクラスだけ足し済みとみなす */
export const initialSeeded = () => BUILTIN_CLASSES.filter((b) => b.since === 1).map((b) => b.cls.id);

// ---- 保存・読み出し ----

/** @returns {{ data, added: string[] }} added = 今回新しく足した組み込みクラスのid */
export function loadData() {
  const raw = readJSON(KEY_DATA);
  let data = null;
  if (raw) {
    try {
      data = normalizeData(raw);
    } catch (e) {
      console.warn('保存データが読めないため初期データを使います', e);
    }
  }
  if (!data) {
    // はじめて使う端末：組み込みクラスすべて入り
    writeJSON(KEY_SEEDED, BUILTIN_CLASSES.map((b) => b.cls.id));
    return { data: defaultData(), added: [] };
  }
  const seeded = readJSON(KEY_SEEDED);
  const r = addBuiltinClasses(data, Array.isArray(seeded) ? seeded : initialSeeded());
  writeJSON(KEY_SEEDED, r.seeded);
  if (r.added.length) writeJSON(KEY_DATA, r.data);
  return { data: r.data, added: r.added };
}

export const saveData = (data) => writeJSON(KEY_DATA, data);
export const loadRun = () => readJSON(KEY_RUN);
export const saveRun = (run) => writeJSON(KEY_RUN, run);
export const loadSettings = () => ({ sound: true, theme: 'light', ...(readJSON(KEY_SETTINGS) || {}) });
export const saveSettings = (s) => writeJSON(KEY_SETTINGS, s);
