// 共通：DOMヘルパー、状態、履歴、編集操作
export const api = window.lvs;

// ---------- DOM ----------
export function h(tag, attrs, ...kids) {
  const el = tag === 'svg' || tag === 'path' || tag === 'circle' || tag === 'rect' ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style') { if (typeof v === 'string') el.style.cssText = v; else for (const [p, x] of Object.entries(v)) { if (x == null) continue; p.startsWith('--') ? el.style.setProperty(p, x) : (el.style[p] = x); } }
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'draggable' || k === 'textContent' || k === 'innerHTML' || k === 'src') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = c => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c.nodeType ? c : document.createTextNode(String(c))); };
  kids.forEach(add);
  return el;
}
export const icon = (d, size = 14, sw = 1.3, vb = 16) => h('svg', { width: size, height: size, viewBox: `0 0 ${vb} ${vb}`, fill: 'none', stroke: 'currentColor', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('path', { d }));
export const btn = (label, onClick, attrs = {}) => h('button', { type: 'button', ...attrs, class: 'btn ' + (attrs.class || ''), onClick }, label);

// ---------- ユーティリティ ----------
export const uid = (p = 'c') => p + Math.random().toString(36).slice(2, 9);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const frame = t => Math.round(t * S.project.fps) / S.project.fps;
export function tc(t, withFrames = true) {
  const fps = S.project.fps; t = Math.max(0, t);
  const f = Math.round(t * fps), ff = f % fps, s = Math.floor(f / fps);
  const p = n => String(n).padStart(2, '0');
  const base = `${p(Math.floor(s / 3600))}:${p(Math.floor(s % 3600 / 60))}:${p(s % 60)}`;
  return withFrames ? `${base}:${p(ff)}` : base;
}
export const mmss = t => { t = Math.max(0, Math.round(t)); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
export const secs = t => (Math.round(t * 10) / 10).toFixed(1);

// ---------- 状態 ----------
export const TRACK_H = { V3: 24, V2: 32, V1: 50, A1: 44, A2: 28, A3: 22, T1: 24, VO: 30 };
const defaultTracks = () => [
  { id: 'V3', kind: 'video', label: 'テロップ' }, { id: 'V2', kind: 'video', label: 'Bロール' }, { id: 'V1', kind: 'video', label: 'メイン映像' },
  { id: 'A1', kind: 'audio', label: '会話' }, { id: 'A2', kind: 'audio', label: 'BGM' }, { id: 'A3', kind: 'audio', label: '効果音' },
  { id: 'T1', kind: 'text', label: '字幕' }
].map(t => ({ ...t, locked: false, hidden: false, muted: false, solo: false, denoise: false }));

export const newProject = () => ({
  name: '無題のプロジェクト', width: 1920, height: 1080, fps: 30,
  media: [], tracks: defaultTracks(), clips: [], markers: [], scenes: [],
  inPoint: null, outPoint: null, aiLevel: 2, mode: 'human',
  brief: { text: '', duration: 180, subs: true, bgm: 'low' }
});

export const S = {
  project: newProject(),
  t: 0, playing: false, rate: 1,
  sel: new Set(), selText: null,
  tool: 'select', snap: true, link: true, pps: 12, trackScale: 1, aiMarks: 'subtle',
  ui: { left: 'media', right: null, preset: '標準編集', mediaView: 'list', mediaFilter: 'all', mediaQuery: '', mediaSel: null, safe: true, pop: null, palette: false, exportDlg: null, rightTab: 'log' },
  assist: null, review: null,
  full: { running: false, paused: false, step: -1, steps: [], log: [], confirm: null, band: null, ghosts: [], plan: null, sub: '' },
  history: [], hIndex: -1, filePath: null, saved: true, savedAt: null,
  sys: null, comms: [], jobs: []
};

const listeners = {};
export const on = (ev, fn) => { (listeners[ev] ||= []).push(fn); };
export const emit = (ev, arg) => { (listeners[ev] || []).forEach(fn => fn(arg)); };
let pending = new Set(), raf = 0;
// 画面の再描画を予約する。names を省くと全体。
export function refresh(...names) {
  (names.length ? names : ['all']).forEach(n => pending.add(n));
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; const p = pending; pending = new Set(); emit('render', p); });
}
export const toast = (msg, kind = '') => emit('toast', { msg, kind });

// ---------- 参照 ----------
export const P = () => S.project;
export const track = id => P().tracks.find(t => t.id === id);
export const media = id => P().media.find(m => m.id === id);
export const clip = id => P().clips.find(c => c.id === id);
export const clipsOn = id => P().clips.filter(c => c.track === id).sort((a, b) => a.start - b.start);
export const end = c => c.start + c.dur;
export const projectEnd = () => P().clips.reduce((m, c) => Math.max(m, end(c)), 0);
export const trackH = t => Math.round((TRACK_H[t.id] || (t.kind === 'video' ? 32 : 28)) * S.trackScale);
export const srcOf = m => api.fileUrl(m.proxy || m.path);
export function group(ids) {
  const out = new Set(ids);
  if (S.link) for (const id of ids) { const c = clip(id); if (c?.linkId) P().clips.forEach(o => { if (o.linkId === c.linkId) out.add(o.id); }); }
  return [...out];
}
export const editable = c => !track(c.track)?.locked;
export function audible(t) { const solo = P().tracks.some(x => x.kind === 'audio' && x.solo); return t.kind === 'audio' && !t.muted && (!solo || t.solo); }

// ---------- 履歴（人間とAIの操作を1本に並べる） ----------
const snap = () => JSON.stringify({ tracks: P().tracks, clips: P().clips, markers: P().markers, scenes: P().scenes, inPoint: P().inPoint, outPoint: P().outPoint });
function applySnap(s) { Object.assign(P(), JSON.parse(s)); S.sel = new Set([...S.sel].filter(id => clip(id))); S.selText = clip(S.selText) ? S.selText : null; }
export function commit(label, actor = 'human') {
  S.history.length = S.hIndex + 1;
  S.history.push({ label, actor, time: Date.now(), snap: snap() });
  if (S.history.length > 300) S.history.shift();
  S.hIndex = S.history.length - 1;
  S.saved = false; emit('dirty'); refresh();
}
export function restore(i) { if (i < 0 || i >= S.history.length) return; S.hIndex = i; applySnap(S.history[i].snap); S.saved = false; emit('dirty'); refresh(); }
export const undo = () => { if (S.hIndex > 0) { toast('取り消し：' + S.history[S.hIndex].label); restore(S.hIndex - 1); } };
export const redo = () => { if (S.hIndex < S.history.length - 1) { restore(S.hIndex + 1); toast('やり直し：' + S.history[S.hIndex].label); } };
export function resetHistory(label = 'プロジェクトを開始') { S.history = [{ label, actor: 'human', time: Date.now(), snap: snap() }]; S.hIndex = 0; }

// ---------- バックグラウンド処理（ヘッダーの「AI 解析中」に出る） ----------
export async function job(label, fn) {
  const j = { id: uid('j'), label, p: null };
  S.jobs.push(j); refresh('header');
  try { return await fn(p => { j.p = p; refresh('header'); }); }
  finally { S.jobs = S.jobs.filter(x => x !== j); refresh('header'); }
}

// ---------- 編集操作 ----------
// 範囲 [a,b) を空ける（上書き編集）。except は残すクリップ。
export function clearRange(trackId, a, b, except = new Set()) {
  const out = [];
  for (const c of P().clips) {
    if (c.track !== trackId || except.has(c.id) || end(c) <= a + 1e-6 || c.start >= b - 1e-6) { out.push(c); continue; }
    if (c.start < a - 1e-6) out.push({ ...c, dur: a - c.start, fadeOut: 0 });
    if (end(c) > b + 1e-6) out.push({ ...c, id: c.start < a - 1e-6 ? uid() : c.id, start: b, in: c.kind === 'text' || c.kind === 'image' ? 0 : c.in + (b - c.start), dur: end(c) - b, fadeIn: 0 });
  }
  P().clips = out;
}
const baseClip = () => ({ id: uid(), linkId: null, in: 0, ai: false, gain: 0, fadeIn: 0, fadeOut: 0, opacity: 1, grade: { brightness: 1, contrast: 1, saturation: 1 }, xf: { x: 0.5, y: 0.5, s: 1 } });
// 映像の配置：x, y は中心位置（画面に対する割合）、s は大きさ（1 = 全画面）
export const xfOf = c => c.xf || { x: 0.5, y: 0.5, s: 1 };
export const firstTrack = (kind, prefer) => P().tracks.find(t => t.id === prefer && t.kind === kind && !t.locked) || P().tracks.filter(t => t.kind === kind && !t.locked).pop() || null;

// 素材をタイムラインに置く。映像＋音声はリンクして V と A に配置。
export function placeMedia(m, t, { vTrack, aTrack, srcIn = 0, dur = null, ai = false, linkAudio = true } = {}) {
  t = frame(Math.max(0, t));
  const d = frame(dur ?? (m.kind === 'image' ? 5 : Math.max(0.1, m.duration - srcIn)));
  const ids = []; const linkId = uid('l');
  if (m.kind !== 'audio') {
    const tr = track(vTrack) || firstTrack('video', 'V1'); if (!tr || tr.locked) return ids;
    clearRange(tr.id, t, t + d);
    const c = { ...baseClip(), track: tr.id, kind: m.kind === 'image' ? 'image' : 'video', mediaId: m.id, start: t, dur: d, in: srcIn, ai, linkId: m.hasAudio && linkAudio ? linkId : null };
    P().clips.push(c); ids.push(c.id);
  }
  if (m.hasAudio && (m.kind === 'audio' || linkAudio)) {
    const tr = track(aTrack) || firstTrack('audio', m.kind === 'audio' ? (m.duration > 30 ? 'A2' : 'A3') : 'A1') || firstTrack('audio', 'A1');
    if (tr && !tr.locked) {
      clearRange(tr.id, t, t + d);
      const c = { ...baseClip(), track: tr.id, kind: 'audio', mediaId: m.id, start: t, dur: d, in: srcIn, ai, linkId: m.kind === 'audio' ? null : linkId };
      P().clips.push(c); ids.push(c.id);
    }
  }
  return ids;
}
export const TEXT_STYLES = {
  sub: { size: 44, bold: false, color: '#ffffff', x: 0.5, y: 0.86, box: true, font: 'Yu Gothic' },
  title: { size: 96, bold: true, color: '#ffffff', x: 0.5, y: 0.46, box: false, font: 'Yu Gothic' },
  name: { size: 52, bold: true, color: '#ffffff', x: 0.2, y: 0.78, box: true, font: 'Yu Gothic' },
  lower: { size: 48, bold: false, color: '#ffffff', x: 0.5, y: 0.74, box: true, font: 'Yu Gothic' }
};
export function addText(trackId, t, dur, text, style = 'sub', ai = false) {
  t = frame(t); dur = frame(dur);
  clearRange(trackId, t, t + dur);
  const c = { ...baseClip(), track: trackId, kind: 'text', mediaId: null, start: t, dur, text, style: { ...TEXT_STYLES[style] }, ai };
  P().clips.push(c); return c;
}

// 分割。リンクしたクリップは右側どうしを新しいリンクにする。
export function splitAt(t, ids = null) {
  t = frame(t);
  const targets = (ids ? group(ids).map(clip) : P().clips).filter(c => c && editable(c) && c.start < t - 1e-3 && end(c) > t + 1e-3);
  const linkMap = {};
  for (const c of targets) {
    const right = { ...c, id: uid(), start: t, dur: end(c) - t, in: c.kind === 'video' || c.kind === 'audio' ? c.in + (t - c.start) : 0, fadeIn: 0, style: c.style && { ...c.style }, grade: { ...c.grade }, xf: c.xf && { ...c.xf } };
    if (c.linkId) right.linkId = (linkMap[c.linkId] ||= uid('l'));
    c.dur = t - c.start; c.fadeOut = 0;
    P().clips.push(right);
  }
  return targets.length;
}
export function deleteClips(ids) { const g = new Set(group(ids).filter(id => editable(clip(id)))); P().clips = P().clips.filter(c => !g.has(c.id)); S.sel = new Set(); if (g.has(S.selText)) S.selText = null; return g.size; }

// リップル削除：ロックされていない全トラックから [a,b) を抜いて後ろを詰める。
export function rippleDelete(a, b, { markAi = false } = {}) {
  a = frame(a); b = frame(b); const d = b - a; if (d <= 0) return;
  for (const t of P().tracks) {
    if (t.locked) continue;
    clearRange(t.id, a, b);
    for (const c of P().clips) if (c.track === t.id && c.start >= b - 1e-6) { c.start = frame(c.start - d); if (markAi && Math.abs(c.start - a) < 1e-3 && t.kind !== 'text') c.ai = true; }
  }
  P().markers = P().markers.filter(m => m.t < a || m.t >= b).map(m => m.t >= b ? { ...m, t: m.t - d } : m);
  for (const s of P().scenes) { const sa = s.start, sb = s.start + s.dur; const cut = Math.max(0, Math.min(sb, b) - Math.max(sa, a)); if (sa >= b) s.start -= d; else if (sa > a) s.start = a; s.dur = Math.max(0, s.dur - cut); }
}
export function snapPoints(excludeIds = new Set()) {
  const pts = [0, S.t];
  for (const c of P().clips) if (!excludeIds.has(c.id)) pts.push(c.start, end(c));
  for (const m of P().markers) pts.push(m.t);
  if (P().inPoint != null) pts.push(P().inPoint); if (P().outPoint != null) pts.push(P().outPoint);
  return pts;
}
export function snapTo(t, pts, tolPx = 7) {
  if (!S.snap) return { t, hit: null };
  let best = null, bd = tolPx / S.pps;
  for (const p of pts) { const d = Math.abs(p - t); if (d < bd) { bd = d; best = p; } }
  return best == null ? { t, hit: null } : { t: best, hit: best };
}
export function addMarker(t = S.t, note = '', ai = false) { P().markers.push({ id: uid('m'), t: frame(t), note, ai }); P().markers.sort((a, b) => a.t - b.t); }

// ---------- 書き出し前チェック ----------
export function subWarnings(c) {
  const w = []; const lines = String(c.text || '').split('\n'); const len = Math.max(...lines.map(l => [...l].length));
  if (len > 26) w.push(`1行 ${len}文字（目安26文字まで）`);
  const cps = [...String(c.text || '').replace(/\s/g, '')].length / Math.max(0.1, c.dur);
  if (cps > 9) w.push(`表示時間が短い（${cps.toFixed(1)}文字/秒）`);
  if (c.dur < 0.7) w.push('表示が0.7秒未満');
  const st = c.style || {}; const halfW = len * (st.size || 44) * 0.5 / P().width;
  if ((st.x ?? 0.5) - halfW < 0.05 || (st.x ?? 0.5) + halfW > 0.95 || (st.y ?? 0.86) > 0.95 || (st.y ?? 0.86) < 0.05) w.push('セーフエリアからはみ出しています');
  return w;
}
export async function runChecks() {
  const out = []; const used = new Set(P().clips.map(c => c.mediaId).filter(Boolean));
  for (const m of P().media) {
    if (!used.has(m.id)) continue;
    if (m.rights !== 'ok') out.push({ level: 'warn', kind: 'rights', title: `権利情報が未確認：${m.name}`, detail: '商用利用の可否などを確認し、素材パネルで「確認済み」にしてください。', mediaId: m.id });
    if (!(await api.exists(m.path))) out.push({ level: 'error', kind: 'offline', title: `オフラインの素材：${m.name}`, detail: m.path, mediaId: m.id });
  }
  for (const c of P().clips.filter(c => c.kind === 'text')) { const w = subWarnings(c); if (w.length) out.push({ level: 'warn', kind: 'sub', title: `${c.track === 'T1' ? '字幕' : 'テロップ'}「${String(c.text).slice(0, 14)}」`, detail: w.join(' ／ '), t: c.start, clipId: c.id }); }
  // 黒フレーム：映像がどのトラックにもない区間
  const E = projectEnd(); const vis = P().clips.filter(c => (c.kind === 'video' || c.kind === 'image') && !track(c.track)?.hidden).map(c => [c.start, end(c)]).sort((a, b) => a[0] - b[0]);
  let cur = 0; for (const [a, b] of vis) { if (a > cur + 0.05) out.push({ level: 'warn', kind: 'black', title: `黒フレーム ${secs(a - cur)}秒`, detail: `${tc(cur)} から映像がありません。`, t: cur }); cur = Math.max(cur, b); }
  if (E > cur + 0.05) out.push({ level: 'warn', kind: 'black', title: `黒フレーム ${secs(E - cur)}秒`, detail: `${tc(cur)} から映像がありません。`, t: cur });
  if (!P().clips.length) out.push({ level: 'error', kind: 'empty', title: 'タイムラインが空です', detail: '素材を配置してください。' });
  return out;
}
