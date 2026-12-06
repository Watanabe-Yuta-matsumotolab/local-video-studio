// プレビュー：タイムラインの合成再生、字幕の直接編集、コンテキストツールバー
import { h, S, P, api, track, media, clip, end, projectEnd, audible, srcOf, commit, refresh, emit, on, toast, tc, clamp, frame, xfOf, editable } from './core.js';
import { updatePlayhead } from './timeline.js';

const FONTS = ['Yu Gothic', 'Meiryo', 'BIZ UDPGothic', 'Yu Mincho'];
const pool = new Map(); // clipId → { el, kind }
const mediaLayer = h('div', { class: 'layer' });
const textLayer = h('div', { class: 'layer', style: { containerType: 'size', overflow: 'visible' } });
const safeLayer = h('div', { class: 'layer', style: { pointerEvents: 'none' } }, h('div', { class: 'safe', style: 'inset:5%' }), h('div', { class: 'safe', style: 'inset:10%;border-color:oklch(1 0 0 / 0.14)' }));
const uiLayer = h('div', { class: 'layer', style: { overflow: 'visible', pointerEvents: 'none' } });
export const stage = h('div', { class: 'stage', onPointerdown: e => { if (mediaDown(e)) return; if (e.target === stage || e.target.closest('.layer') === mediaLayer) { if (S.selText) { S.selText = null; S.sel = new Set(); refresh('timeline', 'left'); syncNow(true); } } } }, mediaLayer, textLayer, safeLayer, uiLayer);
let tcEl, ioEl, playEl, rateEl, last = 0, rafId = 0, textSig = '', editing = null;

// 小さく重ねた映像（ワイプ）は、プレビュー上でクリックして選び、ドラッグで動かせる
function mediaDown(e) {
  const c = clip(e.target?.dataset?.id); if (!c || c.kind === 'audio' || c.kind === 'text' || xfOf(c).s >= 0.999 || !editable(c)) return false;
  if (!S.sel.has(c.id)) { S.sel = new Set([c.id]); S.selText = null; refresh('timeline', 'left'); syncNow(true); }
  c.xf = { ...xfOf(c) }; const r = stage.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, sx = c.xf.x, sy = c.xf.y; let moved = false;
  const mv = ev => { if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; moved = true; c.xf.x = clamp(sx + (ev.clientX - x0) / r.width, 0, 1); c.xf.y = clamp(sy + (ev.clientY - y0) / r.height, 0, 1); syncNow(); };
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (moved) { commit('映像の位置を変更'); refresh('left'); } };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); return true;
}

// ---------- 再生エンジン ----------
const fadeAt = (c, t) => { const p = t - c.start; let f = 1; if (c.fadeIn > 0 && p < c.fadeIn) f = p / c.fadeIn; if (c.fadeOut > 0 && end(c) - t < c.fadeOut) f = Math.min(f, (end(c) - t) / c.fadeOut); return clamp(f, 0, 1); };
function elFor(c, m) {
  let e = pool.get(c.id); const src = srcOf(m);
  if (e && e.src !== src) { e.el.remove(); pool.delete(c.id); e = null; }
  if (!e) {
    const el = c.kind === 'image' ? h('img', { class: 'media', src, draggable: false }) : c.kind === 'audio' ? new Audio() : h('video', { playsinline: true });
    if (c.kind !== 'image') { el.preload = 'auto'; el.src = src; el.muted = c.kind === 'video'; el.currentTime = c.in; el.addEventListener('error', () => { if (!m.missing) { m.missing = true; refresh('timeline', 'left'); } }); }
    if (c.kind !== 'audio') { el.style.visibility = 'hidden'; el.dataset.id = c.id; mediaLayer.append(el); }
    e = { el, src, kind: c.kind }; pool.set(c.id, e);
  }
  return e.el;
}
export function syncNow(forceText = false) {
  const t = S.t, playing = S.playing && S.rate > 0, need = new Set(), tracks = P().tracks;
  for (const c of P().clips) {
    if (c.kind === 'text') continue; const tr = track(c.track), m = media(c.mediaId); if (!tr || !m) continue;
    if (c.kind === 'audio' ? !audible(tr) : tr.hidden) continue;
    const active = t >= c.start - 1e-4 && t < end(c) - 1e-4;
    if (!active && !(playing && c.start > t && c.start - t < 2.5)) continue;
    need.add(c.id); const el = elFor(c, m); const f = fadeAt(c, t);
    if (c.kind !== 'audio') {
      el.style.visibility = active ? 'visible' : 'hidden'; el.style.zIndex = tracks.length - tracks.indexOf(tr);
      el.style.opacity = (c.opacity ?? 1) * (active ? f : 1); const g = c.grade || {};
      const x = xfOf(c); const small = x.s < 0.999;
      el.style.transform = small || x.x !== 0.5 || x.y !== 0.5 ? `translate(${(x.x - 0.5) * 100}%, ${(x.y - 0.5) * 100}%) scale(${x.s})` : '';
      el.style.outline = small && S.sel.has(c.id) ? `${2 / x.s}px solid var(--blue)` : '';
      el.style.filter = g.brightness !== 1 || g.contrast !== 1 || g.saturation !== 1 ? `brightness(${g.brightness}) contrast(${g.contrast}) saturate(${g.saturation})` : '';
    } else el.volume = clamp(Math.pow(10, (c.gain || 0) / 20) * f, 0, 1);
    if (c.kind === 'image') continue;
    const target = c.in + (t - c.start);
    if (active) {
      if (playing) { if (el.playbackRate !== S.rate) el.playbackRate = S.rate; if (el.paused) { if (Math.abs(el.currentTime - target) > 0.04) el.currentTime = target; el.play().catch(() => {}); } else if (Math.abs(el.currentTime - target) > 0.3) el.currentTime = target; }
      else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - target) > 0.015) el.currentTime = target; }
    } else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - c.in) > 0.04) el.currentTime = c.in; }
  }
  for (const [id, e] of pool) if (!need.has(id)) { if (e.kind !== 'image') { e.el.pause(); e.el.removeAttribute('src'); e.el.load?.(); } e.el.remove?.(); pool.delete(id); }
  renderTexts(forceText); emit('sync');
  if (tcEl) tcEl.textContent = tc(t);
}
function tick(now) {
  rafId = 0; if (!S.playing) return;
  const dt = Math.min(0.1, (now - last) / 1000); last = now; S.t += dt * S.rate;
  const E = projectEnd();
  if (S.t >= E && S.rate > 0) { S.t = E; pause(); return; }
  if (S.t <= 0 && S.rate < 0) { S.t = 0; pause(); return; }
  syncNow(); updatePlayhead(true); rafId = requestAnimationFrame(tick);
}
export function play(rate = 1) { if (!P().clips.length) return; if (S.t >= projectEnd() - 0.02 && rate > 0) S.t = 0; S.rate = rate; S.playing = true; last = performance.now(); if (!rafId) rafId = requestAnimationFrame(tick); uiState(); }
export function pause() { S.playing = false; S.rate = 1; S.t = frame(S.t); syncNow(); updatePlayhead(); uiState(); }
export const toggle = () => (S.playing ? pause() : play());
export function jkl(k) { if (k === 'k') return pause(); const dir = k === 'l' ? 1 : -1; const cur = S.playing ? S.rate : 0; play(Math.sign(cur) === dir ? clamp(cur * 2, -8, 8) : dir); }
export function step(frames) { if (S.playing) pause(); S.t = clamp(frame(S.t + frames / P().fps), 0, Math.max(projectEnd(), S.t)); emit('seek'); }
export function jumpEdit(dir) { const pts = [...new Set([0, projectEnd(), ...P().clips.flatMap(c => [c.start, end(c)])])].sort((a, b) => a - b); const n = dir > 0 ? pts.find(p => p > S.t + 1e-3) : pts.filter(p => p < S.t - 1e-3).pop(); if (n != null) { S.t = n; emit('seek'); } }
function uiState() { if (playEl) { playEl.textContent = S.playing ? '❚❚' : '▶'; playEl.setAttribute('aria-label', S.playing ? '一時停止' : '再生'); } if (rateEl) rateEl.textContent = (S.playing ? S.rate : 1) + '×'; }
on('seek', () => { syncNow(); updatePlayhead(); });

// ---------- 字幕・テロップ ----------
function renderTexts(force) {
  if (editing && document.activeElement === editing) return;
  const t = S.t; const act = P().clips.filter(c => c.kind === 'text' && !track(c.track)?.hidden && ((t >= c.start - 1e-4 && t < end(c) - 1e-4) || c.id === S.selText && false));
  const sig = act.map(c => c.id + '|' + c.text + '|' + JSON.stringify(c.style)).join('§') + '#' + S.selText;
  if (sig === textSig && !force) return; textSig = sig; editing = null;
  textLayer.replaceChildren(); uiLayer.replaceChildren();
  const tracks = P().tracks;
  for (const c of act) {
    const s = c.style || {}; const sel = c.id === S.selText;
    const el = h('div', { class: `tclip ${s.box !== false ? 'box' : 'plain'}${sel ? ' sel' : ''}`, 'data-id': c.id, tabindex: 0,
      style: { left: (s.x ?? 0.5) * 100 + '%', top: (s.y ?? 0.86) * 100 + '%', fontSize: `${(s.size || 44) / 1080 * 100}cqh`, fontWeight: s.bold ? 700 : 500, color: s.color || '#fff', WebkitTextStroke: s.box === false && s.outline ? `0.18em ${s.outline}` : null, paintOrder: s.box === false && s.outline ? 'stroke fill' : null, textShadow: s.box === false && s.outline ? 'none' : null, fontFamily: `'${s.font || 'Yu Gothic'}', 'Yu Gothic', sans-serif`, zIndex: 20 + tracks.length - tracks.indexOf(track(c.track)) },
      onPointerdown: e => textDown(e, c), onDblclick: e => startEdit(e.currentTarget, c), onKeydown: e => { if (e.key === 'Enter' && !e.currentTarget.isContentEditable) { e.preventDefault(); startEdit(e.currentTarget, c); } } }, c.text);
    if (sel) { for (const [l, tp] of [[0, 0], [1, 0], [0, 1], [1, 1]]) el.append(h('span', { class: 'hd', style: { [l ? 'right' : 'left']: '-7px', [tp ? 'bottom' : 'top']: '-7px' } })); uiLayer.append(ctxBar(c)); }
    textLayer.append(el);
  }
}
function textDown(e, c) {
  if (e.currentTarget.isContentEditable) return; e.stopPropagation();
  if (track(c.track)?.locked) { toast(`${c.track} はロックされています`); return; }
  if (S.selText !== c.id) { S.selText = c.id; S.sel = new Set([c.id]); refresh('timeline', 'left'); syncNow(true); }
  const r = stage.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, sx = c.style.x ?? 0.5, sy = c.style.y ?? 0.86; let moved = false;
  const mv = ev => { if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; moved = true; let nx = sx + (ev.clientX - x0) / r.width, ny = sy + (ev.clientY - y0) / r.height; if (Math.abs(nx - 0.5) < 0.012) nx = 0.5; c.style.x = clamp(nx, 0, 1); c.style.y = clamp(ny, 0, 1); syncNow(true); };
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (moved) commit('テキストの位置を変更'); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}
function startEdit(el, c) {
  if (track(c.track)?.locked) return; el.querySelectorAll('.hd').forEach(n => n.remove());
  el.contentEditable = 'true'; editing = el; el.focus(); document.getSelection().selectAllChildren(el);
  const done = () => { el.removeEventListener('blur', done); const txt = el.innerText.replace(/\n+$/, ''); editing = null; if (txt !== c.text) { c.text = txt || ' '; commit('テキストを編集'); } syncNow(true); };
  el.addEventListener('blur', done);
  el.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Escape' || (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey))) { ev.preventDefault(); el.blur(); } });
}
function ctxBar(c) {
  const s = c.style; const set = (k, v, label) => { s[k] = v; commit(label); syncNow(true); };
  const below = (s.y ?? 0.86) < 0.3;
  const aiRun = async (kind) => {
    const model = S.sys?.llm?.models?.[0]?.name; if (!model) return toast('ローカルLLM（Ollama）が見つかりません', 'err');
    toast(kind === 'rephrase' ? 'AI：言い換え中…' : 'AI：翻訳中…', 'ai');
    try {
      const r = await api.llm({ model, system: 'あなたは動画字幕の編集者です。JSONで {"text": "..."} だけを返してください。', prompt: kind === 'rephrase' ? `次の字幕を、意味を変えずに、より簡潔で読みやすい日本語に言い換えてください（26文字以内が目安）。\n字幕：${c.text}` : `次の字幕を${/[ぁ-んァ-ヶ一-龠]/.test(c.text) ? '自然な英語' : '自然な日本語'}に翻訳してください。\n字幕：${c.text}` });
      if (r?.text && clip(c.id)) { c.text = String(r.text); c.ai = true; commit(kind === 'rephrase' ? 'AI：字幕を言い換え' : 'AI：字幕を翻訳', 'ai'); syncNow(true); }
    } catch (e) { toast('AIの処理に失敗しました：' + e.message, 'err'); }
  };
  const pos = e => emit('menu', { e, items: [['下・中央', () => { s.x = 0.5; s.y = 0.86; commit('位置を変更'); syncNow(true); }], ['上・中央', () => { s.x = 0.5; s.y = 0.12; commit('位置を変更'); syncNow(true); }], ['中央', () => { s.x = 0.5; s.y = 0.5; commit('位置を変更'); syncNow(true); }], ['左下', () => { s.x = 0.22; s.y = 0.8; commit('位置を変更'); syncNow(true); }]] });
  return h('div', { class: 'ctxbar', style: { left: clamp(s.x ?? 0.5, 0.3, 0.7) * 100 + '%', top: `calc(${(s.y ?? 0.86) * 100}% ${below ? '+' : '-'} ${(s.size || 44) / 1080 * 60 + 5}cqh)`, transform: below ? 'translate(-50%, 0)' : null, pointerEvents: 'auto' }, onPointerdown: e => e.stopPropagation() },
    h('select', { 'aria-label': 'フォント', onChange: e => set('font', e.target.value, 'フォントを変更') }, FONTS.map(f => h('option', { value: f, selected: f === (s.font || 'Yu Gothic') }, f))),
    h('input', { type: 'number', min: 12, max: 300, value: s.size || 44, 'aria-label': '文字サイズ', onChange: e => set('size', clamp(Number(e.target.value) || 44, 12, 300), '文字サイズを変更'), onKeydown: e => e.stopPropagation() }),
    h('button', { class: s.bold ? 'on' : '', style: 'font-weight:700', title: '太字', onClick: () => set('bold', !s.bold, '太字を切り替え') }, 'B'),
    h('input', { type: 'color', value: s.color || '#ffffff', 'aria-label': '文字色', onChange: e => set('color', e.target.value, '文字色を変更') }),
    h('button', { class: s.box !== false ? 'on' : '', title: '背景の帯', onClick: () => set('box', s.box === false, '背景を切り替え') }, '背景'),
    h('button', { onClick: pos }, '位置 ▾'),
    h('span', { class: 'sep' }),
    h('button', { class: 'put', onClick: () => aiRun('rephrase') }, 'AI：言い換え'),
    h('button', { class: 'put', onClick: () => aiRun('translate') }, '翻訳'));
}

// ---------- 画面 ----------
export function viewerNode({ bar = true, tag = null, tagAi = false } = {}) {
  const p = P(); stage.style.setProperty('--ar', p.width / p.height); safeLayer.style.display = S.ui.safe ? '' : 'none';
  stage.querySelector('.vtag')?.remove(); if (tag) stage.append(h('div', { class: 'vtag' + (tagAi ? ' ai' : '') }, tag));
  const empty = !p.clips.length;
  const wrap = h('div', { class: 'vwrap' }, stage, empty && h('div', { class: 'dropzone' }, h('div', {}, h('div', { style: 'font-size:14px;color:var(--tx);font-weight:500' }, p.media.length ? '素材をタイムラインにドラッグしてください' : '動画・音声・画像をここにドロップ'), h('div', {}, p.media.length ? '素材をダブルクリックすると末尾に追加されます' : 'または'), !p.media.length && h('button', { class: 'btn white', style: 'margin-top:6px', onClick: () => emit('cmd', 'import') }, '素材を読み込む'), h('div', { class: 'mute', style: 'margin-top:10px;font-size:11px' }, '素材はこのPCの中だけで処理され、外部には送信されません'))));
  const ratios = [['16:9', 1920, 1080], ['9:16', 1080, 1920], ['1:1', 1080, 1080]];
  const node = h('div', { class: 'col', style: { width: '100%', height: '100%', background: 'var(--bg1)', minHeight: 0 } },
    bar && h('div', { class: 'vbar' }, h('span', { style: 'color:var(--tx)' }, 'メインシーケンス'), h('span', { class: 'mono', style: 'font-size:10.5px' }, `${p.width}×${p.height} · ${p.fps}p`),
      h('div', { class: 'row', style: { marginLeft: 'auto', gap: '6px' } },
        h('button', { class: 'opt', title: '画面比率', onClick: e => emit('menu', { e, items: ratios.map(([n, w, hh]) => [`${n}（${w}×${hh}）`, () => { p.width = w; p.height = hh; S.saved = false; refresh(); }]) }) }, `比率 ${ratios.find(r => r[1] === p.width && r[2] === p.height)?.[0] || '—'} ▾`),
        h('button', { class: 'opt' + (S.ui.safe ? ' on' : ''), onClick: () => { S.ui.safe = !S.ui.safe; refresh('center'); } }, 'セーフエリア'))),
    wrap,
    h('div', { class: 'transport' },
      tcEl = h('span', { class: 'mono blue', style: 'font-size:12px' }, tc(S.t)),
      ioEl = h('span', { class: 'mono mute', style: 'font-size:10.5px', title: 'イン点 I · アウト点 O（Alt+X で解除）' }, `I ${p.inPoint != null ? tc(p.inPoint) : '--:--:--:--'} · O ${p.outPoint != null ? tc(p.outPoint) : '--:--:--:--'}`),
      h('div', { class: 'row grow', style: { justifyContent: 'center', gap: '4px' } },
        h('button', { class: 'tb', title: '前の編集点（↑）', 'aria-label': '前の編集点', onClick: () => jumpEdit(-1) }, '|◀'), h('button', { class: 'tb', title: '1フレーム戻る（←）', 'aria-label': '1フレーム戻る', onClick: () => step(-1) }, '◀|'),
        playEl = h('button', { class: 'tb play', title: '再生・停止（Space）', 'aria-label': '再生', onClick: toggle }, '▶'),
        h('button', { class: 'tb', title: '1フレーム進む（→）', 'aria-label': '1フレーム進む', onClick: () => step(1) }, '|▶'), h('button', { class: 'tb', title: '次の編集点（↓）', 'aria-label': '次の編集点', onClick: () => jumpEdit(1) }, '▶|')),
      rateEl = h('span', { class: 'mono dim', title: '再生速度（J K L）', style: 'font-size:10.5px;padding:1px 6px;border-radius:3px;border:1px solid oklch(0.3 0.005 260)' }, '1×'),
      h('span', { class: 'mono mute', style: 'font-size:11px' }, tc(projectEnd()))));
  uiState(); textSig = ''; queueMicrotask(() => syncNow(true));
  return node;
}
