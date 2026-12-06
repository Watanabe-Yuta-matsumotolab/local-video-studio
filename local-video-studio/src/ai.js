// AI機能：無音検出（D2）、前後比較レビュー（D4）、字幕生成、完全AI制作（D3）
import { h, btn, S, P, api, uid, media, clip, track, clipsOn, end, projectEnd, group, srcOf, commit, restore, refresh, emit, toast, job, tc, mmss, secs, clamp, frame,
  placeMedia, addText, rippleDelete, addMarker, firstTrack } from './core.js';
import { doChecks, applyPreset } from './panels.js';
import { viewerNode, pause } from './viewer.js';
import { directWithAi } from './yukkuri.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const llmModel = () => S.sys?.llm?.models?.[0]?.name || null;
const LEVELS = { 1: '提案のみ', 2: '承認付き', 3: '自動実行' };

// =====================================================================
// 無音検出（AIアシスト）
// =====================================================================
function speechClips() {
  let ids = group([...S.sel]).filter(id => { const c = clip(id); return c && (c.kind === 'video' || c.kind === 'audio') && media(c.mediaId)?.hasAudio; });
  if (!ids.length) ids = group(clipsOn('A1').map(c => c.id));
  const seen = new Set(), reps = [];
  // リンクした映像＋音声は1回だけ解析する（音声クリップを優先）
  for (const c of ids.map(clip).sort((a, b) => (a.kind === 'audio' ? 0 : 1) - (b.kind === 'audio' ? 0 : 1))) { const key = c.linkId || c.id; if (seen.has(key)) continue; seen.add(key); reps.push(c); }
  return { ids, reps: reps.sort((a, b) => a.start - b.start) };
}
export async function detectSilence(over = {}) {
  const { ids, reps } = speechClips();
  if (!reps.length) return toast('音声のあるクリップを選択してください（選択がなければ A1 全体が対象です）');
  const opts = { noise: -35, min: 0.8, pad: 0.1, ...(S.assist?.opts || {}), ...over };
  S.review = null; S.assist = { targetIds: ids, range: { a: Math.min(...ids.map(id => clip(id).start)), b: Math.max(...ids.map(id => end(clip(id)))) }, cands: [], opts, status: 'run' };
  S.ui.right = 'ai'; emit('layout'); refresh();
  try {
    const cands = [];
    await job('無音を検出', async () => {
      for (const c of reps) {
        const m = media(c.mediaId); const found = await api.silence(m.path, { from: c.in, to: c.in + c.dur, noise: opts.noise, min: opts.min });
        for (const s of found) { const a = frame(c.start + (s.a - c.in) + opts.pad), b = frame(c.start + (s.b - c.in) - opts.pad); if (b - a >= 0.2) cands.push({ id: uid('s'), a, b, on: true, note: '', clipId: c.id }); }
      }
    });
    if (!S.assist) return;
    // 他のトラックの切り替えやマーカーに近い候補には注意を付ける
    const tset = new Set(ids.map(id => clip(id).track));
    for (const cd of cands) {
      const near = P().clips.find(o => !tset.has(o.track) && [o.start, end(o)].some(p => p > cd.a - 0.5 && p < cd.b + 0.5 && p > 0.01));
      const mk = P().markers.find(k => k.t > cd.a - 0.5 && k.t < cd.b + 0.5);
      if (near) { const t = track(near.track); cd.note = `${t.label}の切替に近い`; cd.warn = `この無音の近くで ${t.id}（${t.label}）が切り替わります。削除すると${t.locked ? 'ロック中の' : ''}${t.label}と映像がずれる可能性があります。`; }
      else if (mk) { cd.note = 'マーカーに近い'; cd.warn = `この無音の近くにマーカー（${tc(mk.t)}）があります。`; }
    }
    S.assist.cands = cands.sort((a, b) => a.a - b.a); S.assist.status = 'done';
    if (!cands.length) toast(`${opts.min}秒以上の無音は見つかりませんでした`);
    else if (P().aiLevel === 3) { applySilence(cands.filter(c => c.on)); toast('L3 自動実行：無音削除を適用しました（Ctrl+Z で取り消せます）', 'ai'); }
    refresh();
  } catch (e) { S.assist = null; toast('無音検出に失敗しました：' + e.message, 'err'); refresh(); }
}
export function applySilence(list) {
  if (!list.length) return;
  const total = list.reduce((s, c) => s + (c.b - c.a), 0);
  for (const cd of [...list].sort((a, b) => b.a - a.a)) rippleDelete(cd.a, cd.b, { markAi: true });
  closeReview(false); S.assist = null; S.sel = new Set();
  commit(`AI：無音削除 ${list.length}件（−${secs(total)}秒）`, 'ai');
  S.t = Math.min(S.t, projectEnd()); emit('seek');
}
export function dismissAssist() { closeReview(false); S.assist = null; refresh(); }

// AIへの依頼（Ctrl+J）。ローカルLLMがあれば意図を解釈し、なければキーワードで振り分ける。
export async function askAi(text) {
  text = text.trim(); if (!text) return;
  let act = null, reply = '';
  const model = llmModel();
  if (model) {
    try {
      const r = await job('AIが依頼を解釈中', () => api.llm({ model, system: 'あなたは動画編集ソフトのアシスタントです。ユーザーの依頼を次のいずれかの操作に振り分け、JSONだけを返します。\n{"action":"silence","min":無音の最小秒数(省略可),"pad":残す余白の秒数(省略可)} 無音・間の削除\n{"action":"captions"} 字幕・文字起こしの生成\n{"action":"full","brief":"制作指示"} 動画全体の自動制作\n{"action":"direct","hint":"演出の方針(省略可)"} ゆっくり実況のセリフに表情・立ち絵の動き・効果音などの演出を付ける\n{"action":"none","reply":"日本語で短い回答"} それ以外', prompt: text }));
      act = r?.action; reply = r?.reply || '';
      if (act === 'silence') return detectSilence({ ...(r.min > 0 ? { min: clamp(Number(r.min), 0.2, 5) } : {}), ...(r.pad >= 0 && r.pad != null ? { pad: clamp(Number(r.pad), 0, 1) } : {}) });
      if (act === 'full') { P().brief.text = r.brief || text; applyPreset('完全AI制作'); return; }
      if (act === 'direct') return directWithAi(r.hint || '');
    } catch (e) { console.warn(e); }
  }
  if (!act) act = /無音|間を|ま を|詰め|カット/.test(text) ? 'silence' : /字幕|文字起こし|テロップ/.test(text) ? 'captions' : /自動|全部|おまかせ|作って/.test(text) ? 'full' : 'none';
  if (act === 'silence') return detectSilence();
  if (act === 'captions') return generateCaptions();
  if (act === 'full') { P().brief.text = text; applyPreset('完全AI制作'); return; }
  S.ui.aiReply = reply || 'この依頼はまだ自動では実行できません。「無音を削除」「字幕を生成」「動画を自動で作って」などを試してください。'; refresh('right');
}

export function aiPanel() {
  const A = S.assist, lv = P().aiLevel; const sel = group([...S.sel]).map(clip).filter(Boolean);
  const tgt = A ? A.targetIds.map(clip).filter(Boolean) : sel;
  const name = tgt.length ? [...new Set(tgt.map(c => c.kind === 'text' ? 'テキスト' : media(c.mediaId)?.name))].slice(0, 2).join('、') + ' · ' + [...new Set(tgt.map(c => c.track))].join(' + ') : '選択なし（A1 全体）';
  const range = tgt.length ? `${tc(Math.min(...tgt.map(c => c.start)))} – ${tc(Math.max(...tgt.map(end)))}` : `${tc(0)} – ${tc(projectEnd())}`;
  const on = A?.cands.filter(c => c.on) || []; const cut = on.reduce((s, c) => s + (c.b - c.a), 0);
  const o = A?.opts || { noise: -35, min: 0.8, pad: 0.1 };
  let reqEl;
  return [
    h('div', { class: 'phead' }, h('span', { class: 'put' }, 'AIアシスト'), h('div', { style: 'margin-left:auto' }, h('button', { class: 'iconbtn sm', title: '閉じる（Ctrl+3）', 'aria-label': 'AIパネルを閉じる', onClick: () => { S.ui.right = null; emit('layout'); refresh(); } }, '✕'))),
    h('div', { class: 'psec', style: 'gap:2px' }, h('div', { class: 'plabel' }, h('span', {}, A ? '対象（検出した範囲）' : '対象（タイムラインで選択中）')), h('div', { class: 'ell', style: 'font-weight:500' }, name), h('div', { class: 'mono blue', style: 'font-size:10.5px' }, range)),
    h('div', { class: 'psec', style: 'gap:7px' }, h('div', { class: 'plabel' }, h('span', {}, '自動化レベル'), h('span', {}, 'このプロジェクト')),
      h('div', { class: 'seg3', style: 'grid-template-columns:repeat(3,1fr)' }, [1, 2, 3].map(n => h('button', { class: lv === n ? 'on' : '', onClick: () => { P().aiLevel = n; S.saved = false; refresh('right', 'header'); } }, `L${n} ${n === 3 ? '自動' : LEVELS[n]}`))),
      h('div', { class: 'mute', style: 'font-size:10.5px;line-height:1.5' }, { 1: 'AIは候補を出すだけです。適用は必ず前後比較を通します。', 2: 'AIの編集は、あなたが承認してから適用します。', 3: 'AIの編集をすぐ適用します。Ctrl+Z と履歴から戻せます。' }[lv] + ' 権利未確認の素材は、どのレベルでも個別に確認します。')),
    A?.status === 'run' && h('div', { class: 'psec row put' }, h('span', { class: 'spin' }), '無音を検出しています…'),
    A?.cands.length > 0 && h('div', { class: 'aicard', style: 'margin:10px 10px 0;min-height:0;flex-shrink:1' },
      h('div', { style: 'padding:10px 10px 6px;display:flex;flex-direction:column;gap:4px' },
        h('div', { class: 'row', style: 'justify-content:space-between;align-items:baseline' }, h('span', { style: 'font-weight:600' }, `無音区間 ${A.cands.length}件`), h('span', { class: 'mono put', style: 'font-size:10.5px' }, `${on.length}件選択 · −${secs(cut)}秒`)),
        h('div', { class: 'dim', style: 'font-size:11px;line-height:1.5' }, `${o.min}秒以上（${o.noise} dB以下）の無音を検出しました。前後 ${o.pad}秒を残して詰めます。${A.cands.some(c => c.note) ? '注意のある候補は確認してください。' : ''}`)),
      h('div', { style: 'display:flex;flex-direction:column;padding:0 4px;overflow-y:auto;min-height:0' }, A.cands.map((c, i) => candRow(c, i, false))),
      h('div', { class: 'row', style: 'padding:8px 10px 10px;gap:6px' },
        h('button', { class: 'btn primary grow', onClick: () => openReview(0) }, '比較して確認 ', h('span', { class: 'mono', style: 'font-weight:500;font-size:10.5px' }, 'Alt+↵')),
        lv > 1 && btn(`${on.length}件を適用`, () => applySilence(on), { disabled: !on.length }),
        btn('却下', dismissAssist, { class: 'ghost' }))),
    !A && h('div', { class: 'psec' }, h('div', { class: 'plabel' }, h('span', {}, 'AIに任せる')),
      h('button', { class: 'lrow', style: 'width:100%;border:1px solid var(--line2);padding:8px 10px', onClick: () => detectSilence() }, h('div', { class: 'col grow', style: 'text-align:left;gap:1px' }, h('span', { style: 'font-weight:500' }, '無音を検出して詰める'), h('span', { class: 'mute', style: 'font-size:10.5px' }, '候補を出し、前後を比較してから適用')), h('span', { class: 'kbd' }, 'Alt+S')),
      h('button', { class: 'lrow', style: 'width:100%;border:1px solid var(--line2);padding:8px 10px', onClick: () => generateCaptions() }, h('div', { class: 'col grow', style: 'text-align:left;gap:1px' }, h('span', { style: 'font-weight:500' }, '字幕を生成'), h('span', { class: 'mute', style: 'font-size:10.5px' }, S.sys?.whisper ? 'ローカルの音声認識で文字起こし' : '音声認識モデルの導入が必要です')), h('span', { class: 'kbd' }, 'Alt+C')),
      h('button', { class: 'lrow', style: 'width:100%;border:1px solid var(--line2);padding:8px 10px', onClick: () => applyPreset('完全AI制作') }, h('div', { class: 'col grow', style: 'text-align:left;gap:1px' }, h('span', { style: 'font-weight:500' }, '完全AI制作'), h('span', { class: 'mute', style: 'font-size:10.5px' }, '指示と素材から、構成・編集・字幕までAIが作成')))),
    S.ui.aiReply && h('div', { class: 'psec' }, h('div', { class: 'plabel put' }, h('span', {}, 'AIからの返答'), h('button', { onClick: () => { S.ui.aiReply = ''; refresh('right'); } }, '✕')), h('div', { style: 'font-size:11.5px;line-height:1.6;user-select:text' }, S.ui.aiReply)),
    h('form', { style: 'margin:auto 10px 10px;flex:none;position:relative', onSubmit: e => { e.preventDefault(); const v = reqEl.value; reqEl.value = ''; askAi(v); } },
      reqEl = h('input', { class: 'field', id: 'ai-request', style: 'width:100%;height:34px;padding-right:52px;border-radius:7px', placeholder: '選択範囲についてAIに依頼…', 'aria-label': 'AIに依頼', onKeydown: e => e.stopPropagation() }),
      h('span', { class: 'kbd', style: 'position:absolute;right:10px;top:10px' }, 'Ctrl+J'))
  ];
}
function candRow(c, i, focusable) {
  return h('div', { class: 'crow' + (focusable && S.review?.index === i ? ' focus' : ''), style: 'cursor:default', onClick: () => { S.t = c.a; emit('seek'); if (S.review) { S.review.index = i; refresh('center', 'right', 'timeline'); } } },
    h('button', { class: 'check' + (c.on ? ' on' : ''), role: 'checkbox', 'aria-checked': c.on ? 'true' : 'false', 'aria-label': `候補 ${i + 1} を適用`, onClick: e => { e.stopPropagation(); c.on = !c.on; refresh('right', 'timeline', 'center'); } }, c.on ? '✓' : ''),
    h('span', { class: 'mono mute', style: 'width:20px' }, '#' + (i + 1)), h('span', { class: 'mono' }, tc(c.a, false).slice(3)), h('span', { class: 'mono dim' }, secs(c.b - c.a) + 's'),
    h('span', { class: 'ell', style: `margin-left:auto;font-size:10.5px;color:${c.note ? 'var(--yellow)' : 'var(--mute)'}` }, c.note || (c.on ? '' : '残す')));
}

// =====================================================================
// AI編集レビュー（前後比較）
// =====================================================================
const vB = h('video', { playsinline: true }), vA = h('video', { playsinline: true });
let rvRaf = 0, rvKey = '', rvInfo = null;
function reviewSrc(cd) {
  const cs = (S.assist?.targetIds || []).map(clip).filter(c => c && cd.a >= c.start - 0.01 && cd.a < end(c));
  const c = cs.find(x => x.kind === 'video') || cs[0]; if (!c) return null;
  const m = media(c.mediaId), sa = c.in + (cd.a - c.start), sb = c.in + (cd.b - c.start);
  return { c, m, sa, sb, pre: Math.max(c.in, sa - 2), post: Math.min(c.in + c.dur, sb + 2) };
}
function rvTick() {
  rvRaf = 0; if (!S.review || !rvInfo) return; const { sa, sb, pre, post } = rvInfo; const R = S.review;
  if (vB.currentTime >= post - 0.03 || vB.currentTime < pre - 0.3) vB.currentTime = pre;
  if (vA.currentTime >= sa && vA.currentTime < sb - 0.02) vA.currentTime = sb;
  if (vA.currentTime >= post - 0.03 || vA.currentTime < pre - 0.3) vA.currentTime = pre;
  const listen = R.mode === 'toggle' ? R.show : R.listen; vB.muted = listen !== 'before'; vA.muted = listen !== 'after';
  if (R.loop) { if (vB.paused) vB.play().catch(() => {}); if (vA.paused) vA.play().catch(() => {}); } else { if (!vB.paused) vB.pause(); if (!vA.paused) vA.pause(); }
  rvRaf = requestAnimationFrame(rvTick);
}
export function openReview(i = 0) {
  if (!S.assist?.cands.length) return; pause();
  S.review = { index: clamp(i, 0, S.assist.cands.length - 1), mode: S.review?.mode || 'side', show: 'after', listen: 'after', loop: true, split: 50 };
  S.t = S.assist.cands[S.review.index].a; S.ui.right = 'review'; emit('layout'); emit('seek'); refresh();
}
export function closeReview(doRefresh = true) {
  if (!S.review) return; S.review = null; rvInfo = null; rvKey = ''; cancelAnimationFrame(rvRaf); rvRaf = 0; vB.pause(); vA.pause();
  if (S.ui.right === 'review') S.ui.right = S.assist ? 'ai' : null; if (doRefresh) { emit('layout'); refresh(); }
}
export function reviewNav(d) { if (!S.review) return; S.review.index = (S.review.index + d + S.assist.cands.length) % S.assist.cands.length; S.t = S.assist.cands[S.review.index].a; emit('seek'); refresh('center', 'right', 'timeline'); }
export function reviewToggle() { if (!S.review) return; S.review.mode = 'toggle'; S.review.show = S.review.show === 'after' ? 'before' : 'after'; refresh('center'); }

function drawStrip(cv, m, parts, w, hgt) {
  cv.width = w; cv.height = hgt; const g = cv.getContext('2d'); const total = parts.reduce((s, p) => s + (p.b - p.a), 0); let x0 = 0;
  for (const p of parts) {
    const pw = (p.b - p.a) / total * w;
    if (p.cut) { g.fillStyle = 'rgba(60,30,90,0.7)'; g.fillRect(x0, 0, pw, hgt); g.strokeStyle = 'rgba(190,140,255,0.6)'; g.lineWidth = 1; g.beginPath(); for (let k = -hgt; k < pw; k += 6) { g.moveTo(x0 + k, hgt); g.lineTo(x0 + k + hgt, 0); } g.save(); g.rect(x0, 0, pw, hgt); g.clip(); g.stroke(); g.restore(); g.setLineDash([3, 3]); g.strokeStyle = 'rgb(190,140,255)'; g.strokeRect(x0 + 0.5, 0.5, pw - 1, hgt - 1); g.setLineDash([]); }
    else { g.fillStyle = 'oklch(0.36 0.05 165)'; g.fillRect(x0, 0, pw, hgt); }
    if (m.wave) { g.fillStyle = p.cut ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.4)'; for (let i = 0; i < pw; i += 2) { const k = Math.floor((p.a + i / pw * (p.b - p.a)) * m.wave.rate); const v = (m.wave.peaks[k] || 0) / 255 * hgt * 0.85; g.fillRect(x0 + i, hgt - v - 1, 1.2, v); } }
    if (p.join) { g.fillStyle = 'rgb(190,140,255)'; g.fillRect(x0 - 1, 0, 2, hgt); }
    x0 += pw;
  }
}
export function reviewNode() {
  const R = S.review, A = S.assist, cd = A.cands[R.index], info = reviewSrc(cd);
  if (!info) return h('div', { class: 'empty' }, 'この候補の元クリップが見つかりません');
  rvInfo = info; const key = info.m.id + ':' + cd.id;
  if (rvKey !== key) { rvKey = key; const src = srcOf(info.m); for (const v of [vB, vA]) { if (v.dataset.src !== src) { v.src = src; v.dataset.src = src; } v.currentTime = info.pre; } }
  if (!rvRaf) rvRaf = requestAnimationFrame(rvTick);
  const pane = (v, which, label) => h('div', { style: `position:relative;background:#000;min-width:0;min-height:0;display:grid;place-items:center;overflow:hidden;cursor:pointer;${R.mode !== 'toggle' && R.listen === which ? 'box-shadow:inset 0 0 0 1.5px var(--blue)' : ''}`, title: 'クリックでこちらの音声を聞く', onClick: () => { R.listen = which; refresh('center'); } },
    (v.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block', v), h('div', { class: 'vtag' + (which === 'after' ? ' ai' : '') }, label), info.m.kind === 'audio' && h('div', { class: 'mute', style: 'position:absolute' }, '音声のみ'));
  let body;
  if (R.mode === 'side') body = h('div', { style: 'flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--line)' }, pane(vB, 'before', '編集前'), pane(vA, 'after', '編集後 · AI'));
  else if (R.mode === 'toggle') body = h('div', { style: 'flex:1;min-height:0;display:grid' }, R.show === 'before' ? pane(vB, 'before', '編集前') : pane(vA, 'after', '編集後 · AI'));
  else { const top = pane(vA, 'after', '編集後 · AI'); top.style.cssText += `;position:absolute;inset:0;clip-path:inset(0 0 0 ${R.split}%)`; const bot = pane(vB, 'before', '編集前'); bot.style.cssText += ';position:absolute;inset:0'; bot.querySelector('.vtag').style.cssText = 'right:auto;left:3%';
    body = h('div', { style: 'flex:1;min-height:0;position:relative' }, bot, top, h('div', { style: `position:absolute;top:0;bottom:0;left:${R.split}%;width:2px;background:var(--tx);pointer-events:none` }), h('input', { type: 'range', min: 0, max: 100, value: R.split, 'aria-label': '比較位置', style: 'position:absolute;left:0;right:0;bottom:8px;width:100%', onInput: e => { R.split = Number(e.target.value); top.style.clipPath = `inset(0 0 0 ${R.split}%)`; e.target.previousSibling.style.left = R.split + '%'; } })); }
  const cvB = h('canvas', { style: 'width:100%;height:24px;border-radius:3px;display:block' }), cvA = h('canvas', { style: 'height:24px;border-radius:3px;display:block' });
  const span = info.post - info.pre, cutLen = info.sb - info.sa; cvA.style.width = (1 - cutLen / span) * 100 + '%';
  queueMicrotask(() => { const w = Math.max(200, cvB.clientWidth || 700); drawStrip(cvB, info.m, [{ a: info.pre, b: info.sa }, { a: info.sa, b: info.sb, cut: true }, { a: info.sb, b: info.post }], w, 24); drawStrip(cvA, info.m, [{ a: info.pre, b: info.sa }, { a: info.sb, b: info.post, join: true }], Math.round(w * (1 - cutLen / span)), 24); });
  const seg = (id, label) => h('button', { class: R.mode === id ? 'on' : '', onClick: () => { R.mode = id; refresh('center'); } }, label);
  return h('div', { class: 'col', style: 'width:100%;height:100%;min-height:0;background:var(--bg1)' },
    h('div', { class: 'row', style: 'height:34px;flex:none;gap:12px;padding:0 12px;border-bottom:1px solid var(--line);white-space:nowrap' },
      h('span', { class: 'put', style: 'font-weight:500' }, 'AI編集レビュー'), h('span', { class: 'dim ell' }, `無音削除 · ${info.m.name}`),
      h('div', { class: 'row', style: 'gap:6px;margin-left:8px' }, h('button', { class: 'iconbtn sm', style: 'border:1px solid oklch(0.3 0.005 260)', 'aria-label': '前の候補', onClick: () => reviewNav(-1) }, '‹'), h('span', { class: 'mono', style: 'font-size:11px' }, `#${R.index + 1} / ${A.cands.length}`), h('button', { class: 'iconbtn sm', style: 'border:1px solid oklch(0.3 0.005 260)', 'aria-label': '次の候補', onClick: () => reviewNav(1) }, '›')),
      h('div', { class: 'seg3', style: 'margin-left:auto;grid-auto-flow:column;background:var(--bg0)' }, seg('side', '左右'), seg('slider', 'スライダー'), seg('toggle', '切替 \\')),
      h('button', { style: `font-size:11px;color:${R.loop ? 'var(--blue)' : 'var(--mute)'}`, title: 'ループ再生の入／切', onClick: () => { R.loop = !R.loop; refresh('center'); } }, '前後2秒をループ')),
    body,
    h('div', { style: 'flex:none;padding:10px 14px 12px;display:flex;flex-direction:column;gap:7px;border-top:1px solid var(--line);background:var(--bg2)' },
      h('div', { class: 'row', style: 'justify-content:space-between;font-size:11px;color:oklch(0.65 0.006 260)' }, h('span', {}, `変更箇所 #${R.index + 1} · 拡大表示${cd.on ? '' : '（この候補は適用しません）'}`), h('span', { class: 'mono' }, `${tc(cd.a)} – ${tc(cd.b)} · −${secs(cd.b - cd.a)}秒`)),
      h('div', { style: 'display:grid;grid-template-columns:44px 1fr;gap:6px 10px;align-items:center' }, h('span', { class: 'mute', style: 'font-size:10.5px' }, '編集前'), cvB, h('span', { class: 'mute', style: 'font-size:10.5px' }, '編集後'), h('div', {}, cvA))));
}
export function reviewPanel() {
  const A = S.assist, R = S.review, cd = A.cands[R.index]; const on = A.cands.filter(c => c.on); const cut = on.reduce((s, c) => s + (c.b - c.a), 0);
  const tgt = A.targetIds.map(clip).filter(Boolean); const len = A.range.b - A.range.a;
  const kv = (k, v, mono) => [h('span', { class: 'mute' }, k), h('span', { class: mono ? 'mono' : '', style: mono ? 'font-size:11px' : '' }, v)];
  const fix = () => { const o = { ...A.opts }; const f = (label, key, stepV, unit) => h('label', { class: 'sl', style: 'grid-template-columns:150px 1fr 40px' }, h('span', {}, label), h('input', { class: 'field', type: 'number', step: stepV, value: o[key], onInput: e => { o[key] = Number(e.target.value); }, onKeydown: e => e.stopPropagation() }), h('span', { class: 'mute' }, unit));
    emit('modal', { title: '修正（AIに再指示）', body: [h('div', { class: 'dim', style: 'line-height:1.6' }, '検出の条件を変えて、候補を作り直します。例：間を0.25秒ずつ残す、1.2秒以上の無音だけを対象にする。'), f('無音とみなす最小の長さ', 'min', 0.1, '秒'), f('前後に残す間', 'pad', 0.05, '秒'), f('無音とみなす音量', 'noise', 1, 'dB')], buttons: [['キャンセル'], ['この条件で再検出', () => { const tg = A.targetIds; S.sel = new Set(tg.filter(clip)); detectSilence({ min: clamp(o.min || 0.8, 0.2, 10), pad: clamp(o.pad || 0, 0, 2), noise: clamp(o.noise || -35, -70, -10) }).then(() => { if (S.assist?.cands.length) openReview(0); }); }, 'primary']] }); };
  return [
    h('div', { class: 'phead', style: 'height:34px' }, '変更内容'),
    h('div', { class: 'psec', style: 'display:grid;grid-template-columns:64px 1fr;gap:5px 10px;font-size:11.5px' },
      kv('対象', `${[...new Set(tgt.map(c => media(c.mediaId)?.name))].slice(0, 2).join('、')}（${[...new Set(tgt.map(c => c.track))].join('・')}）`), kv('範囲', `${tc(A.range.a)} – ${tc(A.range.b)}`, true), kv('編集内容', '無音区間のリップル削除'), kv('結果', `${on.length}件適用で −${secs(cut)}秒（${secs(len)} → ${secs(len - cut)}秒）`)),
    h('div', { class: 'psec' }, h('div', { class: 'put', style: 'font-size:10.5px' }, 'AIによる説明'),
      h('div', { style: 'font-size:11.5px;line-height:1.6;color:oklch(0.84 0.005 260)' }, `${A.opts.min}秒以上・${A.opts.noise} dB以下の区間を無音として検出しました。前後 ${A.opts.pad}秒の間を残して詰めます。ロック中のトラックは動かしません。`),
      cd.warn && h('div', { class: 'warn' }, h('span', { class: 'dot', style: 'background:var(--yellow);margin-top:5px' }), h('span', {}, `#${R.index + 1}：${cd.warn}`))),
    h('div', { class: 'pscroll', style: 'padding:8px 6px' }, A.cands.map((c, i) => candRow(c, i, true))),
    h('div', { style: 'padding:10px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:6px' },
      h('div', { class: 'row', style: 'gap:6px' }, h('button', { class: 'btn primary grow', style: 'height:30px', disabled: !on.length, onClick: () => applySilence(on) }, `選択した${on.length}件を適用`), btn('すべて適用', () => applySilence(A.cands), { style: 'height:30px' })),
      h('div', { class: 'row', style: 'gap:6px' }, btn('修正（AIに再指示）', fix, { class: 'grow' }), btn('キャンセル', () => closeReview(), { class: 'ghost grow' })),
      h('div', { class: 'mute', style: 'font-size:10.5px;text-align:center' }, '適用後も Ctrl+Z で取り消せます。履歴から任意の時点に戻せます。'))
  ];
}

// =====================================================================
// 字幕生成（ローカル音声認識）
// =====================================================================
function splitSub(a, b, text) {
  const chars = [...text]; if (chars.length <= 26) return [{ a, b, text }];
  const parts = []; let cur = '';
  for (const piece of text.split(/(?<=[、。！？!?,.])\s*/)) { if ([...(cur + piece)].length > 24 && cur) { parts.push(cur); cur = piece; } else cur += piece; }
  if (cur) parts.push(cur);
  const fixed = parts.flatMap(p => { const c = [...p]; if (c.length <= 28) return [p]; const n = Math.ceil(c.length / 24), sz = Math.ceil(c.length / n); return Array.from({ length: n }, (_, i) => c.slice(i * sz, (i + 1) * sz).join('')); }).map(s => s.trim()).filter(Boolean);
  const total = fixed.reduce((s, p) => s + [...p].length, 0); let t = a;
  return fixed.map(p => { const d = (b - a) * [...p].length / total; const o = { a: t, b: t + d, text: p }; t += d; return o; });
}
function subsFromChunks(c, chunks, ai = true) {
  let n = 0;
  for (const ch of chunks) {
    const a = Math.max(ch.a, c.in), b = Math.min(ch.b, c.in + c.dur); if (b - a < 0.3) continue;
    for (const s of splitSub(c.start + (a - c.in), c.start + (b - c.in), ch.text)) { if (s.b - s.a < 0.2) continue; addText('T1', s.a, Math.max(0.5, s.b - s.a - 0.04), s.text, 'sub', ai); n++; }
  }
  return n;
}
export async function generateCaptions() {
  if (!S.sys?.whisper) { toast('音声認識モデルが未導入です。ヘッダーの「ローカルAI」から導入してください'); emit('cmd', 'aiStatus'); return 0; }
  if (track('T1')?.locked) { toast('T1（字幕）がロックされています'); return 0; }
  const { reps } = speechClips(); if (!reps.length) { toast('音声のあるクリップがありません'); return 0; }
  let n = 0;
  try {
    await job('字幕を生成', async prog => {
      for (let i = 0; i < reps.length; i++) { const c = reps[i]; const m = media(c.mediaId); S.ui.asrBase = [i, reps.length]; const chunks = await api.transcribe(m.path, { from: c.in, to: c.in + c.dur }); if (clip(c.id)) n += subsFromChunks(clip(c.id), chunks); prog((i + 1) / reps.length); }
    });
    if (n) { commit(`AI：字幕 ${n}件を生成`, 'ai'); S.ui.left = 'cap'; emit('layout'); refresh(); toast(`字幕を ${n}件 生成しました。内容を確認してください`, 'ai'); } else toast('発話が見つかりませんでした');
  } catch (e) { toast('字幕の生成に失敗しました：' + e.message, 'err'); }
  return n;
}

// =====================================================================
// 完全AI制作
// =====================================================================
const STEPS = ['素材解析', '動画構成の作成', 'ストーリーボード作成', '編集計画の作成', 'タイムライン編集', '字幕・音声処理', '品質確認', 'ユーザーレビュー', '書き出し'];
const F = () => S.full;
const flog = (t, why, extra = {}) => { F().log.unshift({ id: uid('g'), time: Date.now(), t, why, ...extra }); refresh('right'); };
const setStep = (i, s, meta) => { const st = F().steps[i]; st.s = s; if (meta != null) st.meta = meta; if (s === 'run') F().step = i; refresh('left', 'header'); };
class Stopped extends Error {}
async function gate(token) { while (F().paused && F().token === token) await sleep(150); if (F().token !== token) throw new Stopped(); }
function ask(card) { return new Promise(res => { F().confirm = { ...card, res: v => { F().confirm = null; refresh('right', 'header'); res(v); } }; refresh('right', 'header'); }); }
export function resetFull() { Object.assign(S.full, { running: false, paused: false, step: -1, steps: STEPS.map(t => ({ t, s: 'wait', meta: '' })), log: [], confirm: null, band: null, ghosts: [], plan: null, sub: '', token: (S.full.token || 0) + 1, done: false }); }
export function stopFull(msg) { const f = F(); f.token++; f.running = false; f.paused = false; f.band = null; f.ghosts = []; f.sub = ''; if (f.confirm) { f.confirm = null; } f.steps.forEach(s => { if (s.s === 'run') s.s = 'wait'; }); P().scenes.forEach(s => { if (s.status !== 'done') s.status = 'wait'; }); if (msg) flog(msg, 'ここまでの編集内容はタイムラインに残っています。'); refresh(); }

async function analyzeMedia(token, wantText) {
  const list = P().media.filter(m => !m.missing); let i = 0;
  for (const m of list) {
    await gate(token); setStep(0, 'run', `${++i} / ${list.length}`);
    if (m.hasAudio && m.kind !== 'image' && !m.sil) {
      m.sil = await api.silence(m.path, { noise: -35, min: 0.6 });
      const sp = []; let cur = 0; for (const s of m.sil) { if (s.a - cur >= 0.8) sp.push({ a: Math.max(0, cur - 0.08), b: Math.min(m.duration, s.a + 0.12) }); cur = s.b; }
      if (m.duration - cur >= 0.8) sp.push({ a: Math.max(0, cur - 0.08), b: m.duration }); m.speech = sp; m.speechDur = sp.reduce((s, x) => s + x.b - x.a, 0);
    }
    m.role = m.kind === 'image' ? 'still' : m.kind === 'audio' ? (m.duration > 30 ? 'bgm' : 'sfx') : (m.hasAudio && m.duration >= 12 && (m.speechDur || 0) >= 6 && m.speechDur / m.duration >= 0.25 ? 'talk' : 'broll');
  }
  const vids = list.filter(m => m.kind === 'video');
  if (!vids.some(m => m.role === 'talk') && vids.length) { const v = vids.filter(m => m.hasAudio).sort((a, b) => b.duration - a.duration)[0] || vids[0]; if (vids.length === 1 || v.duration >= 20) { v.role = 'talk'; if (!v.speech?.length) v.speech = [{ a: 0, b: v.duration }]; } }
  if (wantText && S.sys?.whisper) for (const m of list.filter(x => x.role === 'talk' && !x.transcript)) { await gate(token); setStep(0, 'run', '音声認識中'); try { m.transcript = await api.transcribe(m.path, {}); } catch (e) { flog(`${m.name} の音声認識に失敗`, e.message); } }
  return list;
}
function planScenes(list, D) {
  const talk = list.filter(m => m.role === 'talk'); let segs = [];
  if (talk.length) {
    const T = talk.reduce((s, m) => s + m.speech.reduce((q, x) => q + x.b - x.a, 0), 0);
    for (const m of talk) { const mt = m.speech.reduce((q, x) => q + x.b - x.a, 0); let quota = T > D ? D * mt / T : Infinity; for (const x of m.speech) { if (quota < 1.5) break; const d = Math.min(x.b - x.a, quota); if (d < 1) continue; segs.push({ mediaId: m.id, a: x.a, b: x.a + d }); quota -= d; } }
  } else { const vids = list.filter(m => m.kind === 'video' || m.kind === 'image'); const each = D / Math.max(1, vids.length); for (const m of vids) segs.push({ mediaId: m.id, a: 0, b: m.kind === 'image' ? Math.min(5, each) : Math.min(m.duration, each) }); }
  const total = segs.reduce((s, x) => s + x.b - x.a, 0); if (!segs.length) return [];
  const n = clamp(Math.round(total / 26), Math.min(3, segs.length), Math.min(8, segs.length)); const per = total / n; const scenes = []; let cur = [], acc = 0;
  segs.forEach((sg, i) => { cur.push(sg); acc += sg.b - sg.a; const left = segs.length - i - 1, need = n - scenes.length - 1; if ((acc >= per * 0.92 && scenes.length < n - 1) || left === need) { if (left >= need && scenes.length < n - 1) { scenes.push(cur); cur = []; acc = 0; } } });
  if (cur.length) scenes.push(cur);
  const names = n <= 3 ? ['導入', '本編', 'まとめ'] : ['導入', '課題', '解決策', 'デモ', '比較', '事例', '補足', 'まとめ'];
  return scenes.map((sg, i) => ({ id: uid('sc'), title: `S${i + 1} ${i === scenes.length - 1 && scenes.length > 1 ? 'まとめ' : names[Math.min(i, names.length - 2)]}`, segs: sg, dur: sg.reduce((s, x) => s + x.b - x.a, 0), start: 0, status: 'wait', thumb: '', reason: '' }));
}
async function nameScenes(scenes, list) {
  const model = llmModel(); if (!model) return false;
  const desc = scenes.map((s, i) => { const txt = s.segs.map(sg => (media(sg.mediaId).transcript || []).filter(c => c.b > sg.a && c.a < sg.b).map(c => c.text).join('')).join(' ').slice(0, 160); return `S${i + 1}: ${Math.round(s.dur)}秒, 素材=${[...new Set(s.segs.map(sg => media(sg.mediaId).name))].join('/')}${txt ? `, 発話="${txt}"` : ''}`; }).join('\n');
  const r = await api.llm({ model, system: 'あなたは動画ディレクターです。各シーンに短い日本語の見出し（6文字以内）と、そのシーンの役割の説明（40文字以内）を付けます。JSONだけを返します：{"scenes":[{"title":"...","reason":"..."}]}', prompt: `制作指示：${P().brief.text || '（指定なし）'}\nシーンは${scenes.length}個です。順番どおりに${scenes.length}個返してください。\n${desc}` });
  if (!Array.isArray(r?.scenes) || r.scenes.length < scenes.length) return false;
  scenes.forEach((s, i) => { const t = String(r.scenes[i].title || '').replace(/^S\d+\s*/, '').slice(0, 8); if (t) s.title = `S${i + 1} ${t}`; s.reason = String(r.scenes[i].reason || '').slice(0, 60); });
  return true;
}

export async function runFull() {
  const f = F(); if (f.running) return;
  if (!P().media.length) return toast('先に素材を読み込んでください');
  const hasClips = P().clips.some(c => !track(c.track).locked);
  if (hasClips && (await api.confirm({ message: 'タイムラインをAIが作り直します', detail: '現在のタイムライン（ロックされていないトラック）は置き換えられます。履歴からいつでも元に戻せます。', buttons: ['作り直す', 'キャンセル'] })) !== 0) return;
  resetFull(); f.running = true; const token = f.token; const B = P().brief; const lv = P().aiLevel;
  commit('AI作業前のスナップショット', 'ai'); const snapIndex = S.hIndex;
  flog('制作を開始', `自動化レベル L${lv}（${LEVELS[lv]}）。作業前の状態をスナップショットとして保存しました。`, { undo: snapIndex });
  try {
    // 1 素材解析
    setStep(0, 'run'); const list = await analyzeMedia(token, B.subs);
    const roles = r => list.filter(m => m.role === r);
    setStep(0, 'done', `${list.length}件`); flog(`素材 ${list.length}件を解析`, `会話 ${roles('talk').length}件、Bロール ${roles('broll').length}件、BGM ${roles('bgm').length}件、効果音 ${roles('sfx').length}件、画像 ${roles('still').length}件に分類しました。`);
    // 2 構成
    await gate(token); setStep(1, 'run');
    let scenes = planScenes(list, B.duration); if (!scenes.length) throw new Error('映像の素材がありません');
    let named = false; try { named = await nameScenes(scenes, list); } catch (e) { console.warn(e); }
    await gate(token);
    let t = 0; for (const s of scenes) { s.start = t; t += s.dur; } P().scenes = scenes; f.plan = { total: t };
    setStep(1, 'done', `${scenes.length}シーン`); flog(`構成を作成：${scenes.length}シーン・${mmss(t)}`, `${roles('talk').length ? '発話のある区間を順に並べ、' : ''}目標 ${mmss(B.duration)} に合わせて配分しました。${named ? '見出しはローカルLLMが付けました。' : '見出しは標準の名前です。'}`);
    // 3 ストーリーボード
    await gate(token); setStep(2, 'run');
    for (const s of scenes) { await gate(token); const m = media(s.segs[0].mediaId); try { s.thumb = m.kind === 'audio' ? '' : await api.thumb(m.path, m.kind === 'image' ? 0 : s.segs[0].a + 0.4, 240); } catch {} refresh('center'); }
    setStep(2, 'done');
    // 4 編集計画（権利の確認はどのレベルでも止める）
    await gate(token); setStep(3, 'run');
    let brolls = roles('broll'), bgm = B.bgm === 'none' ? null : roles('bgm')[0] || null;
    const usedIds = new Set(scenes.flatMap(s => s.segs.map(x => x.mediaId)));
    for (const m of [...list.filter(x => usedIds.has(x.id)), ...brolls, ...(bgm ? [bgm] : [])].filter((m, i, a) => a.indexOf(m) === i)) {
      if (m.rights === 'ok') continue;
      const v = await ask({ title: 'あなたの確認が必要です', text: `${m.name} は権利情報（商用利用の可否など）が未確認です。この動画で使いますか？`, actions: [['確認済みにして使う', 'use', 'white'], ['使わない', 'skip']] });
      if (F().token !== token) throw new Stopped();
      if (v === 'use') { m.rights = 'ok'; flog(`${m.name} を確認済みにしました`, 'あなたが権利情報を確認済みとして、使用を許可しました。'); }
      else { if (bgm === m) bgm = null; brolls = brolls.filter(x => x !== m); if (usedIds.has(m.id)) { scenes.forEach(s => { s.segs = s.segs.filter(x => x.mediaId !== m.id); s.dur = s.segs.reduce((q, x) => q + x.b - x.a, 0); }); scenes = scenes.filter(s => s.segs.length); let q = 0; scenes.forEach((s, i) => { s.start = q; q += s.dur; s.title = s.title.replace(/^S\d+/, 'S' + (i + 1)); }); P().scenes = scenes; f.plan.total = q; } flog(`${m.name} を使用しません`, '権利未確認のため、計画から外しました。'); }
    }
    if (!scenes.length) throw new Error('使用できる素材がなくなりました');
    setStep(3, 'done', `${scenes.reduce((s, x) => s + x.segs.length, 0)}カット`);
    if (lv < 3) { const v = await ask({ title: lv === 1 ? '提案のみ（L1）：計画ができました' : '編集計画の承認', text: `${scenes.length}シーン・${mmss(f.plan.total)} の構成を作りました。ストーリーボードを確認して、タイムラインへの適用を承認してください。`, actions: [['タイムラインに適用', 'go', 'white'], ['やめる', 'stop']] }); if (F().token !== token) throw new Stopped(); if (v !== 'go') { stopFull('計画の適用を見送りました'); return; } }
    // 5 タイムライン編集
    await gate(token); setStep(4, 'run');
    const locked = id => track(id)?.locked; if (locked('V1') || locked('A1')) throw new Error('V1 または A1 がロックされています');
    P().clips = P().clips.filter(c => track(c.track).locked); P().markers = P().markers.filter(m => !m.ai);
    f.ghosts = scenes.flatMap(s => { let q = s.start; return s.segs.map(sg => { const g = { track: 'V1', start: q, dur: sg.b - sg.a, key: s.id }; q += g.dur; return g; }); });
    f.band = { from: 0 }; let at = 0, bi = 0; S.pps = clamp(900 / Math.max(20, f.plan.total + 2), 2, 300);
    for (let i = 0; i < scenes.length; i++) {
      await gate(token); const s = scenes[i]; s.status = 'run'; f.sub = s.title.split(' ')[0]; s.start = at; refresh();
      for (const sg of s.segs) {
        await gate(token); const m = media(sg.mediaId); const d = frame(sg.b - sg.a);
        placeMedia(m, at, { vTrack: 'V1', aTrack: 'A1', srcIn: sg.a, dur: d, ai: true });
        if (brolls.length && d >= 3.5 && !s.broll && !locked('V2')) { const b = brolls[bi++ % brolls.length]; const bd = Math.min(4, b.duration, d - 1.4); placeMedia(b, at + 0.8, { vTrack: 'V2', dur: bd, ai: true, linkAudio: false }); s.broll = 1; }
        at = frame(at + d); f.ghosts = f.ghosts.filter(g => !(g.key === s.id && g.start < at - 0.01)); f.band.from = at;
        setStep(4, 'run', `${f.sub} · ${Math.round(at / f.plan.total * 100)}%`); refresh('timeline', 'center'); emit('seek'); await sleep(140);
      }
      s.dur = at - s.start; s.status = 'done'; const before = S.hIndex; commit(`AI：${s.title} を配置`, 'ai');
      flog(`${s.title} を配置（${secs(s.dur)}秒）`, (s.reason || `${s.segs.length}カットを V1・A1 に並べました。`) + (s.broll ? ` 単調にならないよう Bロールを1件重ねました。` : ''), { undo: before });
    }
    f.band = null; f.ghosts = []; f.sub = ''; setStep(4, 'done', mmss(at));
    // 6 字幕・音声
    await gate(token); setStep(5, 'run');
    if (lv === 1) { const v = await ask({ title: '字幕・音声処理の承認', text: '字幕の生成とBGMの配置を行います。', actions: [['実行する', 'go', 'white'], ['この工程を飛ばす', 'skip']] }); if (F().token !== token) throw new Stopped(); if (v !== 'go') { setStep(5, 'done', 'スキップ'); bgm = null; B._skipSubs = true; } }
    if (B.subs && !B._skipSubs && !locked('T1')) {
      let n = 0; for (const c of clipsOn('V1')) { const m = media(c.mediaId); if (m?.transcript) n += subsFromChunks(c, m.transcript); }
      if (n) { const before = S.hIndex; commit(`AI：字幕 ${n}件を生成`, 'ai'); flog(`字幕 ${n}件を生成`, 'ローカルの音声認識で文字起こしし、26文字を目安に分割しました。聞き取りは必ず確認してください。', { undo: before, act: '確認', go: 'cap' }); }
      else flog('字幕は生成していません', S.sys?.whisper ? '発話が検出されませんでした。' : '音声認識モデルが未導入のためです。ヘッダーの「ローカルAI」から導入できます。');
    }
    delete B._skipSubs;
    if (bgm && !locked('A2')) {
      const gain = B.bgm === 'low' ? -22 : -15; let q = 0; const ids = [];
      while (q < at - 0.05) { const d = Math.min(bgm.duration, at - q); ids.push(...placeMedia(bgm, q, { aTrack: 'A2', dur: d, ai: true })); q += d; }
      ids.map(clip).forEach((c, i, a) => { c.gain = gain; if (i === 0) c.fadeIn = 1; if (i === a.length - 1) c.fadeOut = Math.min(2, c.dur / 2); });
      const before = S.hIndex; commit('AI：BGMを配置', 'ai'); flog(`BGM を A2 に配置（${gain} dB）`, `会話の邪魔にならないよう${B.bgm === 'low' ? '控えめな' : '標準の'}音量にし、最後を2秒でフェードアウトしました。`, { undo: before });
    } else if (B.bgm !== 'none' && !bgm) flog('BGMは配置していません', '使用できるBGM素材（30秒より長い音声）がありません。');
    setStep(5, 'done');
    // 7 品質確認
    await gate(token); setStep(6, 'run'); const checks = await doChecks();
    for (const c of checks.filter(c => c.t != null)) addMarker(c.t, c.title + '：' + c.detail, true);
    if (checks.some(c => c.t != null)) commit('AI：要確認マーカーを追加', 'ai');
    setStep(6, 'done', checks.length ? `要確認 ${checks.length}件` : '問題なし'); flog(checks.length ? `品質確認：要確認 ${checks.length}件` : '品質確認：問題なし', checks.length ? checks.slice(0, 3).map(c => c.title).join('、') + (checks.length > 3 ? ' ほか' : '') + '。タイムラインに黄色のマーカーを付けました。' : '権利情報・字幕・黒フレーム・オフライン素材を確認しました。', { act: checks.length ? '確認' : '', go: 'check' });
    // 8 ユーザーレビュー
    await gate(token); setStep(7, 'you', 'あなた'); f.done = true; S.t = 0; emit('seek');
    const v = await ask({ title: 'あなたの確認が必要です', text: '制作が終わりました。プレビューで全体を確認してください。問題なければ書き出しに進みます。', actions: [['承認して書き出しへ', 'go', 'white'], ['人間主導で調整する', 'human']] });
    if (F().token !== token) throw new Stopped();
    setStep(7, 'done', v === 'go' ? '承認' : '調整へ');
    if (v !== 'go') { f.running = false; switchToHuman(false); return; }
    // 9 書き出し
    setStep(8, 'run', '設定'); emit('cmd', 'export'); flog('書き出しの設定を開きました', '形式と保存先を選ぶと、PC内でエンコードします。');
    setStep(8, 'done', '設定を表示'); f.running = false; refresh();
  } catch (e) {
    if (e instanceof Stopped) return;
    console.error(e); f.steps.forEach(s => { if (s.s === 'run') { s.s = 'err'; s.meta = '中断'; } }); f.running = false; f.band = null; f.ghosts = []; f.confirm = null;
    flog('エラーで中断しました', e.message); toast('完全AI制作を中断しました：' + e.message, 'err'); refresh();
  }
}
export function switchToHuman(log = true) { if (F().running) stopFull(log ? '人間主導に切り替えました' : null); applyPreset('標準編集'); }

export function boardPanel() {
  const f = F(), B = P().brief, run = f.running; const analyzed = P().media.filter(m => m.role).length;
  const done = f.steps.filter(s => s.s === 'done').length;
  const sel = (val, opts, onCh, label) => h('select', { class: 'field', style: 'height:22px;font-size:10.5px;border-radius:10px;padding:0 4px', 'aria-label': label, disabled: run, onChange: e => { onCh(e.target.value); S.saved = false; refresh('left', 'center'); } }, opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val) }, l)));
  return [
    h('div', { class: 'phead' }, '制作指示', h('div', { style: 'margin-left:auto' }, h('button', { class: 'iconbtn sm', title: 'パネルを閉じる', 'aria-label': 'パネルを閉じる', onClick: () => { S.ui.left = null; emit('layout'); refresh(); } }, '«'))),
    h('div', { class: 'psec' },
      h('textarea', { class: 'field', rows: 3, style: 'font-size:12px', placeholder: '例：3分の製品紹介動画。前半は課題、後半はデモ中心。落ち着いたトーンで。', 'aria-label': '制作指示', disabled: run, value: B.text, onChange: e => { B.text = e.target.value; S.saved = false; }, onKeydown: e => e.stopPropagation() }),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' },
        sel(B.duration, [[30, '0:30'], [60, '1:00'], [90, '1:30'], [180, '3:00'], [300, '5:00'], [600, '10:00']], v => { B.duration = Number(v); }, '目標の長さ'),
        h('span', { class: 'tag' }, P().width > P().height ? '16:9' : P().width < P().height ? '9:16' : '1:1'),
        sel(B.subs ? 1 : 0, [[1, '字幕あり'], [0, '字幕なし']], v => { B.subs = v === '1'; }, '字幕'),
        sel(B.bgm, [['low', 'BGM 控えめ'], ['mid', 'BGM 標準'], ['none', 'BGM なし']], v => { B.bgm = v; }, 'BGM'),
        h('span', { class: 'tag', title: '素材も指示もPCの外に送りません' }, '外部送信なし')),
      h('div', { class: 'row mute', style: 'justify-content:space-between;font-size:11px' }, h('span', {}, `素材 ${P().media.length} · 解析済み ${analyzed}`), h('span', {}, llmModelLabel()))),
    h('div', { class: 'plabel', style: 'padding:10px 12px 4px' }, h('span', {}, '制作工程'), h('span', { class: 'mono' }, `${done} / ${STEPS.length}`)),
    h('div', { class: 'pscroll', style: 'padding:0 6px' }, f.steps.map((s, i) => h('div', { class: 'step ' + s.s }, h('span', { class: 'sd' }, s.s === 'done' ? '✓' : s.s === 'err' ? '!' : ''), h('span', { class: 'grow' }, `${i + 1}  ${s.t}`), h('span', { class: 'mono', style: `font-size:10.5px;color:${s.s === 'run' ? 'var(--put)' : s.s === 'you' ? 'var(--blue)' : 'oklch(0.58 0.006 260)'}` }, s.meta)))),
    h('div', { class: 'row', style: 'margin:10px;gap:6px;flex:none' },
      !run ? h('button', { class: 'btn grow', style: 'background:oklch(0.74 0.13 300 / 0.18);border-color:oklch(0.74 0.13 300 / 0.5);color:var(--put);font-weight:600', onClick: runFull }, f.done || f.step >= 0 ? 'もう一度制作する' : 'AIに制作を任せる')
        : [btn(f.paused ? '再開' : '一時停止', () => { f.paused = !f.paused; flog(f.paused ? '一時停止しました' : '再開しました', f.paused ? '現在の処理が終わったところで止まります。' : ''); refresh('left', 'header'); }, { class: 'grow' }),
          btn('指示を追加', () => { let ta; emit('modal', { title: '指示を追加', body: [h('div', { class: 'dim', style: 'line-height:1.6' }, '制作指示に追記します。構成の見出しづけなど、これから行う工程に反映されます。'), ta = h('textarea', { class: 'field', rows: 3, placeholder: '例：デモのシーンを長めに', onKeydown: e => e.stopPropagation() })], buttons: [['キャンセル'], ['追加', () => { const v = ta.value.trim(); if (v) { B.text = (B.text ? B.text + '\n' : '') + v; flog('指示を追加', v); refresh('left'); } }, 'primary']] }); }, { class: 'grow' })])
  ];
}
const llmModelLabel = () => llmModel() ? `LLM：${llmModel().split(':')[0]}` : 'LLMなし（標準ルール）';

export function boardStrip() {
  const sc = P().scenes; const total = sc.reduce((s, x) => s + x.dur, 0);
  if (!sc.length) return h('div', { class: 'board' }, h('div', { class: 'row', style: 'font-size:11.5px;gap:10px' }, h('span', { style: 'font-weight:500' }, 'ストーリーボード'), h('span', { class: 'mute' }, '制作を始めると、AIが作った構成がここに並びます')));
  const label = { done: '完了', run: '編集中', wait: '待機' };
  return h('div', { class: 'board' },
    h('div', { class: 'row', style: 'font-size:11.5px;gap:10px' }, h('span', { style: 'font-weight:500' }, 'ストーリーボード'), h('span', { class: 'mute' }, `${sc.length}シーン · ${mmss(total)} / ${mmss(P().brief.duration)}`), h('span', { class: 'mute', style: 'margin-left:auto' }, 'クリックでそのシーンへ移動')),
    h('div', { class: 'cards' }, sc.map(s => { const here = s.status === 'done' && S.t >= s.start - 1e-3 && S.t < s.start + s.dur; const pend = s.status !== 'done';
      return h('button', { class: `card${here ? ' sel' : ''}${pend ? ' pending' : ''}${s.status === 'run' ? ' run' : ''}`, title: s.reason || s.title, onClick: () => { if (s.status === 'done') { S.t = s.start; emit('seek'); refresh('center', 'timeline'); } } },
        h('div', { class: 'th', style: s.thumb && !pend ? { backgroundImage: `url(${s.thumb})` } : s.thumb ? { backgroundImage: `linear-gradient(oklch(0.19 0.004 260 / 0.7), oklch(0.19 0.004 260 / 0.7)), url(${s.thumb})` } : null }, h('span', { class: 'bd' }, here ? '表示中' : label[s.status] || '待機')),
        h('div', { class: 'col', style: 'padding:4px 6px 5px;gap:1px' }, h('span', { class: 'ell', style: 'font-size:11px;font-weight:500' }, s.title), h('span', { class: 'mono mute', style: 'font-size:9.5px' }, mmss(s.dur)))); })));
}
export function fullCenter() {
  const sc = P().scenes.find(s => s.status === 'done' && S.t >= s.start - 1e-3 && S.t < s.start + s.dur);
  return h('div', { class: 'col', style: 'width:100%;height:100%;min-height:0' }, boardStrip(), h('div', { style: 'flex:1;min-height:0' }, viewerNode({ tag: sc ? `${sc.title.split(' ')[0]} · 確認できます` : null })));
}
export function logPanel() {
  const f = F(), tab = S.ui.rightTab; const c = f.confirm;
  const tabs = h('div', { class: 'phead', style: 'gap:14px;padding:0 12px;font-weight:400' }, h('div', { class: 'tabs' }, [['log', '実行履歴'], ['media', '素材の役割']].map(([id, l]) => h('button', { class: tab === id ? 'on' : '', onClick: () => { S.ui.rightTab = id; refresh('right'); } }, l))));
  const roleName = { talk: '会話', broll: 'Bロール', bgm: 'BGM', sfx: '効果音', still: '画像' };
  return [tabs,
    c && h('div', { class: 'needyou' }, h('div', { class: 'row', style: 'gap:6px;font-weight:600;color:oklch(0.88 0.1 85)' }, h('span', { class: 'dot', style: 'background:var(--yellow);width:7px;height:7px' }), c.title), h('div', { style: 'font-size:11.5px;line-height:1.55;color:var(--tx2)' }, c.text),
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, c.actions.map(([l, v, cls]) => h('button', { class: 'btn sm ' + (cls || ''), style: 'height:26px', onClick: () => c.res(v) }, l)))),
    h('div', { class: 'pscroll' }, tab === 'log'
      ? (f.log.length ? f.log.map(l => h('div', { class: 'logrow' }, h('div', { class: 'row', style: 'align-items:baseline' }, h('span', { class: 'mono mute', style: 'font-size:10px' }, new Date(l.time).toTimeString().slice(0, 5)), h('span', { class: 'grow', style: 'font-weight:500' }, l.t),
          l.go ? h('button', { class: 'blue', style: 'font-size:10.5px', onClick: () => { S.ui.left = l.go; emit('layout'); refresh(); } }, l.act) : l.undo != null && h('button', { class: 'blue', style: 'font-size:10.5px', title: 'この操作の直前の状態に戻します（以降のAI編集も戻ります）', onClick: () => { restore(l.undo); toast('この操作の直前に戻しました'); } }, '戻す')),
          l.why && h('div', { class: 'dim', style: 'font-size:11px;line-height:1.5;padding-left:38px;user-select:text' }, l.why))) : h('div', { class: 'empty' }, 'AIが行った操作と、その理由がここに並びます。'))
      : (P().media.length ? P().media.map(m => h('div', { class: 'lrow', style: 'margin:0 6px' }, h('div', { class: 'thumb', style: m.thumb ? { backgroundImage: `url(${m.thumb})` } : null }), h('span', { class: 'grow ell', style: 'font-size:11.5px' }, m.name), h('span', { class: 'mute', style: 'font-size:10.5px' }, roleName[m.role] || '未解析'), h('span', { class: 'dot', style: { background: m.rights === 'ok' ? 'var(--green)' : 'var(--yellow)' } }))) : h('div', { class: 'empty' }, '素材がありません'))),
    h('div', { style: 'padding:10px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:6px' }, h('button', { class: 'btn primary', style: 'height:30px', onClick: () => switchToHuman() }, '人間主導に切り替えて編集'), h('span', { class: 'mute', style: 'font-size:10.5px;text-align:center' }, 'AIは現在の工程で停止し、編集内容はそのまま残ります'))
  ];
}
