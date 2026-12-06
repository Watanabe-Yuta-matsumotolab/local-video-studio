// タイムライン：7トラック、ツール、ドラッグ編集、AI候補・AI作業帯の表示
import { h, icon, S, P, track, media, clip, clipsOn, end, projectEnd, trackH, group, editable, commit, refresh, emit, toast, tc, mmss, secs, clamp, frame, uid,
  clearRange, placeMedia, splitAt, snapPoints, snapTo, addMarker } from './core.js';

const TOOLS = [['select', '選択', 'V'], ['blade', '分割', 'B'], ['ripple', 'リップル', 'R'], ['roll', 'トリム', 'T'], ['slip', 'スリップ', 'Y'], ['slide', 'スライド', 'U']];
const ICON = {
  eye: 'M1 6s2-3.5 5-3.5S11 6 11 6 9 9.5 6 9.5 1 6 1 6zM6 7.3a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z',
  lock: 'M3 5.5h6v4.5H3zM4.3 5.5V4a1.7 1.7 0 0 1 3.4 0v1.5',
  spk: 'M1.5 4.5h2l2.5-2v7l-2.5-2h-2zM8.5 4a2.5 2.5 0 0 1 0 4M9.8 2.6a4.5 4.5 0 0 1 0 6.8'
};
let root, scroller, canvasEl, phd, tcEl, scrollLeft = 0, snapX = null, dropGhost = null;
const x = t => t * S.pps;
const timeAt = e => clamp((e.clientX - canvasEl.getBoundingClientRect().left) / S.pps, 0, 1e6);
const kindClass = c => { const t = track(c.track); if (c.kind === 'text') return t.kind === 'text' ? 'kT' : 'kG'; if (c.kind === 'audio') return ['kA', 'kM', 'kX'][Math.min(2, P().tracks.filter(k => k.kind === 'audio').indexOf(t))] || 'kA'; return 'kV'; };
export const candOf = () => S.assist?.cands || [];

function drawWave(cv, c, w, hgt) {
  const m = media(c.mediaId); if (!m?.wave) return;
  cv.width = w; cv.height = hgt; const g = cv.getContext('2d'); g.fillStyle = 'rgba(255,255,255,0.34)';
  const { rate, peaks } = m.wave; const gain = Math.pow(10, (c.gain || 0) / 20);
  for (let i = 0; i < w; i += 2) {
    const a = Math.floor((c.in + i / S.pps) * rate), b = Math.max(a + 1, Math.floor((c.in + (i + 2) / S.pps) * rate));
    let p = 0; for (let k = a; k < b && k < peaks.length; k++) if (peaks[k] > p) p = peaks[k];
    const v = Math.min(1, p / 255 * gain) * hgt; g.fillRect(i, hgt - v, 1.2, v);
  }
}

function clipEl(c, lh) {
  const t = track(c.track), m = media(c.mediaId), w = Math.max(2, c.dur * S.pps - 1);
  const k = kindClass(c), sel = S.sel.has(c.id);
  const showAi = c.ai && S.aiMarks !== 'hidden';
  let label = c.kind === 'text' ? String(c.text).replace(/\n/g, ' ') : (m?.name || '（素材なし）');
  if (c.kind === 'audio' && c.gain) label += `  ${c.gain > 0 ? '+' : '−'}${Math.abs(c.gain)} dB`;
  const el = h('div', { class: `clip ${k}${sel ? ' sel' : ''}${showAi && S.aiMarks === 'highlight' ? ' aihl' : ''}`, 'data-id': c.id, style: { left: x(c.start) + 'px', width: w + 'px' }, title: `${label}\n${tc(c.start)} – ${tc(end(c))}（${secs(c.dur)}秒）${c.ai ? '\nAIが変更' : ''}` });
  if (k === 'kV' && m?.thumb && w > 20) el.append(h('div', { class: 'film', style: { backgroundImage: `url(${m.thumb})` } }));
  if (c.kind === 'audio' && w > 6) { const cv = h('canvas'); const ch = Math.max(8, lh - 14); drawWave(cv, c, Math.min(4000, Math.round(w)), ch); el.append(cv); }
  if (c.fadeIn > 0) el.append(h('div', { class: 'fade', style: { left: 0, width: c.fadeIn * S.pps + 'px' } }));
  if (c.fadeOut > 0) el.append(h('div', { class: 'fade out', style: { width: c.fadeOut * S.pps + 'px' } }));
  if (w > 26 && !(t.kind === 'text' && w < 60)) el.append(h('span', { class: 'lab' }, label));
  if (showAi) el.append(h('span', { class: 'aim' }));
  if (m?.missing) el.style.borderColor = 'var(--red)';
  return el;
}

function ruler(width) {
  const r = h('div', { class: 'ruler', onPointerdown: e => { if (e.button === 0 && !e.target.closest('.mk')) scrub(e); } });
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]; const major = steps.find(s => s * S.pps >= 72) || 600; const minor = major / 5;
  const total = width / S.pps;
  if (P().inPoint != null || P().outPoint != null) { const a = P().inPoint ?? 0, b = P().outPoint ?? projectEnd(); if (b > a) r.append(h('div', { class: 'io', style: { left: x(a) + 'px', width: x(b - a) + 'px' } })); }
  if (S.assist?.range) r.append(h('div', { class: 'io', style: { left: x(S.assist.range.a) + 'px', width: x(S.assist.range.b - S.assist.range.a) + 'px' } }));
  for (let t = 0; t <= total; t += minor) r.append(h('span', { class: 'minor', style: { left: x(t) + 'px' } }));
  for (let t = 0; t <= total; t += major) r.append(h('span', { class: 'tick', style: { left: x(t) + 'px' } }, major < 1 ? secs(t) : mmss(t)));
  for (const m of P().markers) r.append(h('button', { class: 'mk' + (m.ai ? ' ai' : ''), style: { left: x(m.t) + 'px' }, title: `${m.ai ? '要確認（AI）' : 'マーカー'} ${tc(m.t)}${m.note ? '\n' + m.note : ''}\nクリックで移動・右クリックで削除`, 'aria-label': 'マーカー ' + tc(m.t),
    onClick: () => { S.t = m.t; emit('seek'); }, onContextmenu: e => { e.preventDefault(); P().markers = P().markers.filter(k => k !== m); commit('マーカーを削除'); } }));
  return r;
}

function header() {
  const st = S.review ? 'review' : S.assist?.cands?.length ? 'assist' : S.full.band ? 'ai' : 'normal';
  const bar = h('div', { class: 'tlbar' },
    h('div', { class: 'row', style: { gap: '2px' } }, TOOLS.slice(0, 3).map(([id, n, k]) => h('button', { class: 'tool' + (S.tool === id ? ' on' : ''), title: `${n}ツール（${k}）`, onClick: () => { S.tool = id; refresh('timeline'); } }, n)),
      (more => h('button', { class: 'tool' + (more ? ' on' : ''), title: 'そのほかの編集ツール（トリム T・スリップ Y・スライド U）', onClick: e => emit('menu', { e, items: TOOLS.slice(3).map(([id, n, k]) => [`${n}（${k}）`, () => { S.tool = id; refresh('timeline'); }]) }) }, more ? more[1] + ' ▾' : 'その他 ▾'))(TOOLS.slice(3).find(t => t[0] === S.tool))),
    h('div', { style: 'width:1px;height:16px;background:oklch(0.3 0.005 260)' }),
    h('button', { class: 'tgl' + (S.snap ? ' on' : ''), title: 'スナップ（S）', onClick: () => { S.snap = !S.snap; refresh('timeline'); } }, 'スナップ'),
    h('button', { class: 'tgl' + (S.link ? ' on' : ''), title: '映像と音声をリンクして動かす', onClick: () => { S.link = !S.link; refresh('timeline'); } }, 'リンク'),
    h('button', { class: 'tgl', title: '再生位置にマーカーを追加（M）', onClick: () => emit('cmd', 'marker') }, 'マーカー ', h('span', { class: 'kbd' }, 'M'))
  );
  if (st === 'normal') {
    const n = P().clips.filter(c => c.ai).length;
    bar.append(h('button', { class: 'hchip', style: { marginLeft: '8px', height: '22px', borderRadius: '4px', color: S.aiMarks === 'hidden' ? 'var(--mute)' : null }, title: 'AIによる変更の表示（控えめ → 強調 → 非表示）',
      onClick: () => { S.aiMarks = { subtle: 'highlight', highlight: 'hidden', hidden: 'subtle' }[S.aiMarks]; refresh('timeline'); } },
      h('span', { style: 'width:6px;height:6px;border-radius:1px;background:var(--pu);transform:rotate(45deg)' }), S.aiMarks === 'hidden' ? 'AI変更 非表示' : `AI変更 ${n}件${S.aiMarks === 'highlight' ? '・強調' : ''}`));
  } else if (st === 'assist') {
    const on = candOf().filter(c => c.on); const cut = on.reduce((s, c) => s + (c.b - c.a), 0);
    bar.append(h('div', { class: 'aichip' }, h('span', { class: 'hatch' }), `無音 ${candOf().length}件 · −${secs(cut)}秒`,
      h('button', { style: 'padding:1px 7px;border-radius:3px;background:oklch(0.74 0.13 300 / 0.2);color:oklch(0.9 0.06 300)', onClick: () => emit('cmd', 'review') }, 'レビュー ', h('span', { class: 'mono' }, 'Alt+↵'))));
  } else if (st === 'review') {
    bar.append(h('div', { class: 'row put', style: { marginLeft: '8px' } }, h('span', { class: 'hatch' }), `レビュー中：無音削除 ${candOf().filter(c => c.on).length} / ${candOf().length}件`));
  } else {
    bar.append(h('div', { class: 'row put', style: { marginLeft: '8px' } }, h('span', { class: 'hatch', style: { background: 'none' } }), 'AIが編集中' + (S.full.sub ? '：' + S.full.sub : '')));
  }
  bar.append(h('div', { class: 'row mute', style: { marginLeft: 'auto', gap: '10px' } },
    h('button', { title: 'トラックの高さ', onClick: () => { S.trackScale = S.trackScale >= 1.4 ? 0.8 : S.trackScale >= 1 ? 1.4 : 1; emit('layout'); refresh('timeline'); } }, '高さ ▾'),
    h('button', { title: '全体を表示', onClick: fit }, '全体'),
    h('span', {}, '−'),
    h('input', { type: 'range', min: 0, max: 100, value: Math.round(Math.log(S.pps / 2) / Math.log(150) * 100), style: { width: '80px' }, 'aria-label': 'ズーム', onInput: e => zoomTo(2 * Math.pow(150, e.target.value / 100)) }),
    h('span', {}, '+')));
  return bar;
}

export function fit() { const w = (scroller?.clientWidth || 1000) - 40; S.pps = clamp(w / Math.max(20, projectEnd() + 2), 2, 300); scrollLeft = 0; refresh('timeline'); }
function zoomTo(pps, anchorX = null) {
  const ax = anchorX ?? scroller.clientWidth / 2; const t = (scroller.scrollLeft + ax) / S.pps;
  S.pps = clamp(pps, 2, 300); scrollLeft = Math.max(0, t * S.pps - ax); refresh('timeline');
}

export function renderTimeline(el) {
  root = el; if (scroller) scrollLeft = scroller.scrollLeft;
  const tracks = P().tracks; const showScenes = P().mode === 'ai' && P().scenes.length > 0;
  const viewW = Math.max(600, (el.clientWidth || 1200) - 156);
  const width = Math.max(viewW, x(Math.max(60, projectEnd() + 30)));
  // 左のトラックヘッダー
  const thd = h('div', { class: 'thd' }, h('div', { class: 'top' }, tcEl = h('span', {}, tc(S.t)), h('button', { style: "color:var(--mute);font-family:var(--sans)", onClick: e => emit('menu', { e, items: [['映像トラックを追加', () => addTrack('video')], ['音声トラックを追加', () => addTrack('audio')]] }) }, '＋ トラック')));
  if (showScenes) thd.append(h('div', { style: 'height:24px;flex:none;display:flex;align-items:center;padding:0 10px;color:var(--dim);border-bottom:1px solid var(--line)' }, 'シーン'));
  for (const t of tracks) {
    const gen = t.kind === 'text' && P().clips.some(c => c.track === t.id && c.ai) && S.aiMarks !== 'hidden';
    const tb = (cls, ic, title, fn) => h('button', { class: 'tb ' + cls, title, 'aria-label': `${t.id} ${title}`, onClick: () => { fn(); commit(`${t.id} ${title}`); } }, icon(ic, 11, 1.2, 12));
    thd.append(h('div', { class: 'throw' + (t.locked ? ' locked' : ''), style: { height: trackH(t) + 'px' } },
      h('span', { class: 'mono', style: 'font-weight:600;width:20px' }, t.id),
      h('span', { class: 'mute grow ell' }, t.label),
      gen && h('span', { style: 'font-size:9px;padding:0 4px;border-radius:3px;color:var(--put);border:1px solid oklch(0.74 0.13 300 / 0.4)' }, 'AI生成'),
      t.kind === 'audio' && h('button', { class: 'tb' + (t.solo ? ' lock on' : ''), title: 'ソロ', 'aria-label': `${t.id} ソロ`, style: 'font:600 9px var(--mono)', onClick: () => { t.solo = !t.solo; commit(`${t.id} ソロ`); } }, 'S'),
      t.kind === 'audio' ? tb(t.muted ? 'off' : 'on', ICON.spk, t.muted ? 'ミュート解除' : 'ミュート', () => { t.muted = !t.muted; }) : tb(t.hidden ? 'off' : 'on', ICON.eye, t.hidden ? '表示する' : '非表示', () => { t.hidden = !t.hidden; }),
      tb('lock' + (t.locked ? ' on' : ''), ICON.lock, t.locked ? 'ロック解除' : 'ロック', () => { t.locked = !t.locked; })));
  }
  // 右のレーン
  canvasEl = h('div', { class: 'tcanvas', style: { width: width + 'px' } }, ruler(width));
  if (showScenes) {
    const row = h('div', { class: 'scrow' });
    for (const s of P().scenes) row.append(h('button', { class: `scene ${s.status || 'done'}${S.t >= s.start && S.t < s.start + s.dur ? ' sel' : ''}`, style: { left: x(s.start) + 'px', width: Math.max(4, x(s.dur) - 3) + 'px' }, title: `${s.title}（${secs(s.dur)}秒）`, onClick: () => { S.t = s.start; emit('seek'); refresh('timeline', 'center'); } }, s.title));
    canvasEl.append(row);
  }
  const targetTracks = new Set((S.assist?.targetIds || []).map(id => clip(id)?.track).filter(Boolean));
  for (const t of tracks) {
    const lh = trackH(t);
    const lane = h('div', { class: `lane${t.locked ? ' locked' : ''}${t.hidden || t.muted ? ' hiddenTrack' : ''}`, 'data-track': t.id, style: { height: lh + 'px' }, onPointerdown: e => laneDown(e, t), onContextmenu: e => laneMenu(e, t) });
    for (const c of clipsOn(t.id)) lane.append(clipEl(c, lh));
    for (const g of S.full.ghosts) if (g.track === t.id) lane.append(h('div', { class: 'clip ghost', style: { left: x(g.start) + 'px', width: Math.max(2, x(g.dur) - 1) + 'px' } }, h('span', { class: 'lab' }, '配置予定')));
    if (targetTracks.has(t.id)) candOf().forEach((cd, i) => lane.append(h('button', { class: `cand${cd.on ? ' on' : ''}${S.review && S.review.index === i ? ' focus' : ''}`, style: { left: x(cd.a) + 'px', width: Math.max(4, x(cd.b - cd.a)) + 'px' }, title: `無音 #${i + 1}　${secs(cd.b - cd.a)}秒${cd.note ? '\n' + cd.note : ''}\nクリックで選択を切り替え`, 'aria-label': `無音候補 ${i + 1}`,
      onPointerdown: e => e.stopPropagation(), onClick: () => { cd.on = !cd.on; if (S.review) S.review.index = i; refresh('timeline', 'right', 'center'); } }, S.review || x(cd.b - cd.a) > 16 ? String(i + 1) : '')));
    canvasEl.append(lane);
  }
  if (S.full.band) canvasEl.append(h('div', { class: 'band', style: { left: x(S.full.band.from) + 'px', right: 0, top: (22 + (showScenes ? 24 : 0)) + 'px' } }, h('span', {}, 'AI処理中')));
  if (snapX != null) canvasEl.append(h('div', { class: 'snapline', style: { left: x(snapX) + 'px' } }));
  if (dropGhost) { const ln = canvasEl.querySelector(`[data-track="${dropGhost.track}"]`); ln?.append(h('div', { class: 'dropghost', style: { left: x(dropGhost.t) + 'px', width: x(dropGhost.dur) + 'px' } })); }
  phd = h('div', { class: 'phd', style: { left: x(S.t) + 'px' } }); canvasEl.append(phd);
  scroller = h('div', { class: 'tscroll', onWheel: e => { if (e.ctrlKey) { e.preventDefault(); zoomTo(S.pps * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX - scroller.getBoundingClientRect().left); } else if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { scroller.scrollLeft += e.deltaY; e.preventDefault(); } },
    onDragover: dragOver, onDragleave: () => { if (dropGhost) { dropGhost = null; refresh('timeline'); } }, onDrop: drop }, canvasEl);
  el.replaceChildren(h('div', { class: 'tl' }, header(), h('div', { class: 'tlbody' }, thd, scroller)));
  scroller.scrollLeft = scrollLeft;
}

export function updatePlayhead(follow = false) {
  if (!phd) return; phd.style.left = x(S.t) + 'px'; if (tcEl) tcEl.textContent = tc(S.t);
  if (follow && scroller) { const px = x(S.t) - scroller.scrollLeft; if (px > scroller.clientWidth - 30 || px < 0) scroller.scrollLeft = Math.max(0, x(S.t) - 80); }
}

function addTrack(kind) {
  const n = P().tracks.filter(t => t.kind === kind).length + 1; const id = (kind === 'video' ? 'V' : 'A') + n;
  const t = { id, kind, label: kind === 'video' ? '映像' : '音声', locked: false, hidden: false, muted: false, solo: false, denoise: false };
  if (kind === 'video') P().tracks.unshift(t); else P().tracks.splice(P().tracks.map(x => x.kind).lastIndexOf('audio') + 1, 0, t);
  emit('layout'); commit(`${id} を追加`);
}

// ---------- ドラッグ操作 ----------
function drag(e, onMove, onUp) {
  const mv = ev => onMove(ev); const up = ev => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); onUp?.(ev); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}
function scrub(e) {
  const set = ev => { S.t = frame(snapTo(timeAt(ev), ev.shiftKey ? [] : P().markers.map(m => m.t).concat(P().clips.flatMap(c => [c.start, end(c)])), 4).t); emit('seek'); };
  set(e); drag(e, set);
}
const neighbors = (c, list) => { const on = list.filter(o => o.track === c.track && o.id !== c.id).sort((a, b) => a.start - b.start); return { prev: on.filter(o => end(o) <= c.start + 1e-3).pop(), next: on.find(o => o.start >= end(c) - 1e-3) }; };
const maxDur = c => { const m = media(c.mediaId); return (c.kind === 'video' || c.kind === 'audio') && m ? m.duration : Infinity; };

function laneDown(e, t) {
  if (e.button !== 0) return;
  const el = e.target.closest('.clip[data-id]'); const time = timeAt(e);
  if (!el) { if (S.sel.size || S.selText) { S.sel = new Set(); S.selText = null; refresh('timeline', 'left', 'center'); } scrub(e); return; }
  const c = clip(el.dataset.id); if (!c) return;
  if (!editable(c)) { toast(`${c.track} はロックされています`); return; }
  if (S.tool === 'blade') { if (splitAt(snapTo(time, [S.t], 5).t, [c.id])) commit('クリップを分割'); return; }
  if (e.shiftKey) { S.sel.has(c.id) ? S.sel.delete(c.id) : S.sel.add(c.id); } else if (!S.sel.has(c.id)) S.sel = new Set([c.id]);
  S.selText = c.kind === 'text' ? c.id : null;
  refresh('timeline', 'left', 'right', 'center');
  const r = el.getBoundingClientRect(); const edge = e.clientX - r.left < 6 ? 'L' : r.right - e.clientX < 6 ? 'R' : null;
  const orig = JSON.stringify(P().clips); const x0 = e.clientX; let moved = false, label = '';
  const ids = group([...S.sel]).filter(id => editable(clip(id))); const idSet = new Set(ids);
  const pts = snapPoints(idSet); const fps = P().fps, minD = 1 / fps;
  const mode = S.tool === 'slip' ? 'slip' : S.tool === 'slide' ? 'slide' : S.tool === 'roll' ? 'roll' : edge ? (S.tool === 'ripple' ? 'ripple' + edge : 'trim' + edge) : 'move';
  const rollEdge = mode === 'roll' ? (e.clientX - r.left < r.width / 2 ? 'L' : 'R') : null;
  drag(e, ev => {
    let dt = (ev.clientX - x0) / S.pps; if (!moved && Math.abs(ev.clientX - x0) < 3) return; moved = true;
    P().clips = JSON.parse(orig); const cur = clip(c.id); const all = P().clips; snapX = null;
    const grp = ids.map(clip).filter(Boolean); const same = grp.filter(o => o.linkId && o.linkId === cur.linkId || o.id === cur.id);
    if (mode === 'move') {
      let best = null;
      for (const o of grp) for (const p of [o.start, end(o)]) { const s = snapTo(p + dt, pts); if (s.hit != null && (best == null || Math.abs(s.t - (p + dt)) < Math.abs(best.d))) best = { d: s.t - (p + dt), hit: s.hit }; }
      if (best) { dt += best.d; snapX = best.hit; }
      dt = Math.max(dt, -Math.min(...grp.map(o => o.start)));
      for (const o of grp) o.start = frame(o.start + dt);
      // 上下のトラックへ（同じ種類のトラックのみ）
      const ln = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.lane'); const tt = ln && track(ln.dataset.track);
      const ok = tt && !tt.locked && tt.id !== cur.track && (cur.kind === 'text' ? (tt.kind === 'text' || tt.kind === 'video') : cur.kind === 'audio' ? tt.kind === 'audio' : tt.kind === 'video');
      if (ok) { const from = cur.track; for (const o of grp) if (o.track === from) o.track = tt.id; }
      label = 'クリップを移動';
    } else if (mode === 'trimL' || mode === 'rippleL') {
      for (const o of same) {
        const nb = neighbors(o, all); let d = dt; const s = snapTo(o.start + d, pts); if (o.id === cur.id && s.hit != null) { d = s.t - o.start; snapX = s.hit; dt = d; }
        d = clamp(d, Math.max(o.kind === 'video' || o.kind === 'audio' ? -o.in : -Infinity, mode === 'trimL' ? (nb.prev ? end(nb.prev) - o.start : -o.start) : -Infinity), o.dur - minD); d = frame(d);
        if (o.kind === 'video' || o.kind === 'audio') o.in += d; o.dur -= d;
        if (mode === 'trimL') o.start += d; else if (o.id === cur.id) for (const k of all) if (!idSet.has(k.id) && !track(k.track).locked && k.start >= end(JSON.parse(orig).find(q => q.id === o.id)) - 1e-3) k.start = frame(k.start - d);
      }
      label = mode === 'trimL' ? 'クリップの先頭をトリム' : 'リップルトリム';
    } else if (mode === 'trimR' || mode === 'rippleR') {
      for (const o of same) {
        const nb = neighbors(o, all); let d = dt; const s = snapTo(end(o) + d, pts); if (o.id === cur.id && s.hit != null) { d = s.t - end(o); snapX = s.hit; dt = d; }
        const oldEnd = end(o);
        d = clamp(d, minD - o.dur, Math.min(maxDur(o) - o.in - o.dur, mode === 'trimR' && nb.next ? nb.next.start - oldEnd : Infinity)); d = frame(d); o.dur += d;
        if (mode === 'rippleR' && o.id === cur.id) for (const k of all) if (!same.includes(k) && !track(k.track).locked && k.start >= oldEnd - 1e-3) k.start = frame(k.start + d);
      }
      label = mode === 'trimR' ? 'クリップの末尾をトリム' : 'リップルトリム';
    } else if (mode === 'slip') {
      for (const o of same) if (o.kind === 'video' || o.kind === 'audio') o.in = frame(clamp(o.in - dt, 0, Math.max(0, maxDur(o) - o.dur)));
      label = 'スリップ';
    } else if (mode === 'slide') {
      for (const o of same) {
        const { prev, next } = neighbors(o, all); let d = dt;
        if (prev) d = clamp(d, minD - prev.dur, maxDur(prev) - prev.in - prev.dur); else d = Math.max(d, -o.start);
        if (next) d = clamp(d, next.kind === 'video' || next.kind === 'audio' ? -next.in : -Infinity, next.dur - minD);
        d = frame(d); if (prev && Math.abs(end(prev) - o.start) < 1e-3) prev.dur += d; o.start += d;
        if (next && Math.abs(next.start - (o.start - d + o.dur)) < 1e-3) { next.start += d; next.dur -= d; if (next.kind === 'video' || next.kind === 'audio') next.in += d; }
      }
      label = 'スライド';
    } else if (mode === 'roll') {
      for (const o of same) {
        const { prev, next } = neighbors(o, all);
        if (rollEdge === 'L' && prev && Math.abs(end(prev) - o.start) < 1e-3) { const d = frame(clamp(dt, Math.max(minD - prev.dur, o.kind === 'video' || o.kind === 'audio' ? -o.in : -Infinity), Math.min(o.dur - minD, maxDur(prev) - prev.in - prev.dur))); prev.dur += d; o.start += d; o.dur -= d; if (o.kind === 'video' || o.kind === 'audio') o.in += d; }
        else if (rollEdge === 'R' && next && Math.abs(next.start - end(o)) < 1e-3) { const d = frame(clamp(dt, Math.max(minD - o.dur, next.kind === 'video' || next.kind === 'audio' ? -next.in : -Infinity), Math.min(next.dur - minD, maxDur(o) - o.in - o.dur))); o.dur += d; next.start += d; next.dur -= d; if (next.kind === 'video' || next.kind === 'audio') next.in += d; }
        else if (rollEdge === 'L') { const d = frame(clamp(dt, Math.max(-o.start, o.kind === 'video' || o.kind === 'audio' ? -o.in : -Infinity), o.dur - minD)); o.start += d; o.dur -= d; if (o.kind === 'video' || o.kind === 'audio') o.in += d; }
        else { const d = frame(clamp(dt, minD - o.dur, maxDur(o) - o.in - o.dur)); o.dur += d; }
      }
      label = '編集点をトリム';
    }
    refresh('timeline'); emit('seek');
  }, () => {
    snapX = null; if (!moved) { if (!e.shiftKey && S.sel.size > 1) { S.sel = new Set([c.id]); refresh('timeline', 'left', 'right'); } return; }
    if (mode === 'move') for (const id of ids) { const o = clip(id); if (o) clearRange(o.track, o.start, end(o), idSet); }
    commit(label);
  });
}

function laneMenu(e, t) {
  e.preventDefault(); const el = e.target.closest('.clip[data-id]'); const time = timeAt(e);
  if (el) { const c = clip(el.dataset.id); if (c && !S.sel.has(c.id)) { S.sel = new Set([c.id]); S.selText = c.kind === 'text' ? c.id : null; refresh('timeline', 'left', 'right', 'center'); } }
  const has = S.sel.size > 0;
  emit('menu', { e, items: [
    ['ここで分割', () => { S.t = frame(time); emit('seek'); emit('cmd', 'split'); }, 'Ctrl+B'],
    ['削除', () => emit('cmd', 'delete'), 'Delete', !has], ['リップル削除', () => emit('cmd', 'rippleDelete'), 'Shift+Delete', !has], null,
    ['AI：無音を検出', () => emit('cmd', 'silence'), 'Alt+S', !has, 'put'], ['AI：字幕を生成', () => emit('cmd', 'captions'), 'Alt+C', false, 'put'], ['AIに依頼…', () => emit('cmd', 'askAi'), 'Ctrl+J', false, 'put'], null,
    ['リンクを解除', () => { for (const id of group([...S.sel])) clip(id).linkId = null; commit('リンクを解除'); }, '', !has],
    ['AI変更マークを消す', () => { for (const id of S.sel) clip(id).ai = false; commit('AI変更マークを消す'); }, '', !has],
    ['ここにマーカー', () => { addMarker(time); commit('マーカーを追加'); }, 'M']
  ] });
}

// ---------- 素材パネルからのドロップ ----------
function dropTarget(e) {
  const m = media(S.ui.dragMedia); if (!m) return null;
  const ln = document.elementFromPoint(e.clientX, e.clientY)?.closest('.lane'); let t = ln && track(ln.dataset.track);
  const want = m.kind === 'audio' ? 'audio' : 'video';
  if (!t || t.kind !== want || t.locked) t = P().tracks.find(k => k.id === (want === 'audio' ? (m.duration > 30 ? 'A2' : 'A3') : 'V1') && !k.locked) || P().tracks.find(k => k.kind === want && !k.locked);
  if (!t) return null;
  const dur = m.kind === 'image' ? 5 : m.duration; const s = snapTo(timeAt(e), snapPoints());
  return { m, track: t.id, t: frame(s.t), dur };
}
function dragOver(e) { if (!S.ui.dragMedia) return; e.preventDefault(); const d = dropTarget(e); if (d && (!dropGhost || dropGhost.t !== d.t || dropGhost.track !== d.track)) { dropGhost = d; refresh('timeline'); } }
function drop(e) {
  const d = dropTarget(e); dropGhost = null; S.ui.dragMedia = null; if (!d) { refresh('timeline'); return; }
  e.preventDefault(); const ids = placeMedia(d.m, d.t, d.m.kind === 'audio' ? { aTrack: d.track } : { vTrack: d.track });
  if (ids.length) { S.sel = new Set(ids); commit(`${d.m.name} を配置`); } else { toast('配置できるトラックがありません（ロック中）'); refresh('timeline'); }
}
