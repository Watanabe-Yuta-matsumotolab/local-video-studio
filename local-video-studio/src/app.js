// アプリ全体：ヘッダー、レール、レイアウト、ショートカット、コマンドパレット、書き出し、保存
import { h, icon, btn, S, P, api, newProject, on, emit, refresh, toast, commit, undo, redo, resetHistory, clip, media, track, clipsOn, end, projectEnd, trackH, group, editable, audible,
  splitAt, deleteClips, rippleDelete, addMarker, addText, tc, mmss, secs, clamp, frame } from './core.js';
import { renderTimeline, updatePlayhead, fit } from './timeline.js';
import { viewerNode, syncNow, play, pause, toggle, jkl, step, jumpEdit } from './viewer.js';
import { LEFT, PRESETS, applyPreset, importPaths, analyze, doChecks, checkCount, toSrt, parseSrt } from './panels.js';
import { scriptPanel, exportSprites, directWithAi } from './yukkuri.js';
import { openScriptFile, saveTraining } from './yukkuri-io.js';
import { aiPanel, reviewNode, reviewPanel, boardPanel, fullCenter, logPanel, detectSilence, generateCaptions, askAi, openReview, closeReview, reviewNav, reviewToggle, dismissAssist, resetFull, switchToHuman, stopFull } from './ai.js';

const $ = id => document.getElementById(id);
const el = { header: $('header'), rail: $('rail'), left: $('left'), center: $('center'), right: $('right'), tl: $('timeline'), ov: $('overlays'), toasts: $('toasts') };

// ---------- レイアウト・描画 ----------
function layout() {
  const L = S.ui.left, R = S.ui.right;
  el.left.style.width = L ? ((L === 'board' ? 272 : LEFT[L]?.[1]) || 252) + 'px' : '0';
  el.right.style.width = R ? ({ ai: 336, review: 340, log: 300 }[R] || 300) + 'px' : '0';
  const showScenes = P().mode === 'ai' && P().scenes.length > 0;
  el.tl.style.height = clamp(P().tracks.reduce((s, t) => s + trackH(t), 0) + 32 + 22 + (showScenes ? 24 : 0) + 12, 180, Math.round(window.innerHeight * 0.6)) + 'px';
}
function keepFocus(box, fn) {
  const a = document.activeElement; let idx = -1, sel = null;
  if (a && box.contains(a)) { idx = [...box.querySelectorAll('input,textarea,select')].indexOf(a); try { sel = [a.selectionStart, a.selectionEnd]; } catch {} }
  const top = box.querySelector('.pscroll')?.scrollTop || 0; fn();
  const ps = box.querySelector('.pscroll'); if (ps) ps.scrollTop = top;
  if (idx >= 0) { const n = box.querySelectorAll('input,textarea,select')[idx]; if (n) { n.focus(); try { if (sel && sel[0] != null) n.setSelectionRange(sel[0], sel[1]); } catch {} } }
}
const renderLeft = () => keepFocus(el.left, () => { const L = S.ui.left; el.left.replaceChildren(...(!L ? [] : L === 'board' ? boardPanel() : (LEFT[L]?.[0]() || [])).flat().filter(Boolean)); });
const renderRight = () => keepFocus(el.right, () => { const R = S.ui.right; if (R === 'review' && !S.review) S.ui.right = S.assist ? 'ai' : null; el.right.replaceChildren(...(S.ui.right === 'review' ? reviewPanel() : S.ui.right === 'ai' ? aiPanel() : S.ui.right === 'log' ? logPanel() : []).flat().filter(Boolean)); });
const renderCenter = () => el.center.replaceChildren(S.review && S.assist ? reviewNode() : P().mode === 'ai' ? fullCenter() : viewerNode());
on('render', set => {
  const all = set.has('all'); if (all) layout();
  if (all || set.has('header')) renderHeader();
  if (all || set.has('rail')) renderRail();
  if (all || set.has('left')) renderLeft();
  if (all || set.has('center')) renderCenter();
  if (all || set.has('right')) renderRight();
  if (all || set.has('timeline')) renderTimeline(el.tl);
});
on('layout', layout);
window.addEventListener('resize', () => { layout(); refresh('timeline'); });

// ---------- ヘッダー ----------
function aiState() {
  const f = S.full;
  if (f.confirm) return ['AI あなたの確認待ち', 'var(--yellow)', false];
  if (f.running) return [f.paused ? 'AI 一時停止中' : `AI 処理中 ${f.steps.filter(s => s.s === 'done').length}/${f.steps.length}`, 'var(--pu)', true];
  if (S.jobs.length) return [`AI ${S.jobs[S.jobs.length - 1].label.replace(/：.*/, '')}中`.replace('を', ' ').replace('中中', '中'), 'var(--pu)', true];
  if (S.review || S.assist?.cands?.length) return ['AI レビュー待ち', 'var(--yellow)', false];
  return ['ローカルAI', 'var(--green)', false];
}
function renderHeader() {
  const p = P(), ai = p.mode === 'ai', st = aiState(), lv = p.aiLevel;
  el.header.replaceChildren(
    h('div', { class: 'row', style: 'gap:6px;min-width:0' },
      h('button', { class: 'logo', title: 'プロジェクトメニュー', 'aria-label': 'プロジェクトメニュー', onClick: e => emit('menu', { e, items: [['新規プロジェクト', () => run('new'), 'Ctrl+N'], ['開く…', () => run('open'), 'Ctrl+O'], ['保存', () => run('save'), 'Ctrl+S'], ['名前を付けて保存…', () => run('saveAs')], null, ['素材を読み込む…', () => run('import'), 'Ctrl+I'], ['書き出し…', () => run('export'), 'Ctrl+E']] }) }, 'LV'),
      h('input', { class: 'pname', value: p.name, 'aria-label': 'プロジェクト名', spellcheck: 'false', onChange: e => { p.name = e.target.value.trim() || '無題のプロジェクト'; markDirty(); refresh('header'); }, onKeydown: e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); } }),
      h('div', { class: 'row mute', style: 'gap:5px;font-size:11px;white-space:nowrap', title: S.filePath || '自動保存（このPC内）' }, h('span', { class: 'dot', style: { background: S.saved ? 'var(--green)' : 'var(--yellow)' } }), S.saved ? '保存済み' + (S.savedAt ? ' ' + new Date(S.savedAt).toTimeString().slice(0, 5) : '') : '未保存')),
    h('button', { class: 'hchip', title: 'ワークスペース', onClick: e => emit('menu', { e, items: Object.keys(PRESETS).map(n => [(S.ui.preset === n ? '✓ ' : '　') + n, () => setPreset(n)]) }) }, icon('M2 3h12v10H2zM6 3v10M6 8h8', 12, 1.4), S.ui.preset, h('span', { class: 'mute' }, '▾')),
    h('div', { class: 'modeseg', role: 'group', 'aria-label': '編集モード' },
      h('button', { class: ai ? '' : 'on', 'aria-pressed': String(!ai), onClick: () => { if (ai) switchToHuman(); } }, '人間主導'),
      h('button', { class: ai ? 'on ai' : '', 'aria-pressed': String(ai), onClick: () => { if (!ai) setPreset('完全AI制作'); } }, h('span', { style: `width:5px;height:5px;border-radius:50%;background:${ai ? 'var(--pu)' : 'oklch(0.74 0.13 300 / 0.45)'}` }), '完全AI')),
    h('div', { class: 'row', style: 'margin-left:auto;gap:8px' },
      h('button', { class: 'row field', style: 'width:126px;height:26px;gap:8px;padding:0 8px;color:oklch(0.58 0.006 260);font-size:11.5px;white-space:nowrap', title: 'コマンドを検索・AIに依頼', onClick: () => openPalette() }, icon('M5 1.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM8 8l2.5 2.5', 12, 1.3, 12), '検索', h('span', { class: 'kbd', style: 'margin-left:auto' }, 'Ctrl+K')),
      h('button', { class: 'hchip' + (lv === 3 ? ' ai' : ''), style: lv === 3 ? 'background:none' : '', title: 'AIの自動化レベル', onClick: e => emit('menu', { e, items: [[1, '提案のみ'], [2, '承認付き'], [3, '自動実行']].map(([n, l]) => [`${lv === n ? '✓ ' : '　'}L${n} ${l}`, () => { p.aiLevel = n; markDirty(); refresh('header', 'right'); }]) }) }, h('span', { class: 'mono', style: 'font-size:10px;font-weight:600' }, 'L' + lv), { 1: '提案のみ', 2: '承認付き', 3: '自動実行' }[lv]),
      h('button', { class: 'hchip pill' + (st[2] ? ' ai' : ''), title: 'ローカルAIの状態（クリックで詳細）', onClick: e => openAiStatus(e.currentTarget) }, st[2] ? h('span', { class: 'spin' }) : h('span', { class: 'dot', style: { background: st[1] } }), st[0]),
      h('button', { class: 'iconbtn', title: '外部通信の記録', 'aria-label': '外部通信の記録', onClick: e => openComms(e.currentTarget) }, icon('M2 2l12 12M5.2 5.6A6 6 0 0 0 3 8M8 4a6 6 0 0 1 5 4M6.5 9.2a2.5 2.5 0 0 1 3 0M8 12h.01', 13, 1.4)),
      h('div', { style: 'width:1px;height:18px;background:oklch(0.3 0.005 260)' }),
      h('div', { class: 'row', style: 'gap:1px' },
        h('button', { class: 'iconbtn', title: '取り消す（Ctrl+Z）', 'aria-label': '取り消す', disabled: S.hIndex <= 0, onClick: undo }, icon('M4 3 1.5 5.5 4 8M2 5.5h6.5a3.5 3.5 0 0 1 0 7H6', 14, 1.4, 14)),
        h('button', { class: 'iconbtn', title: 'やり直す（Ctrl+Shift+Z）', 'aria-label': 'やり直す', disabled: S.hIndex >= S.history.length - 1, onClick: redo }, icon('M10 3l2.5 2.5L10 8M12 5.5H5.5a3.5 3.5 0 0 0 0 7H8', 14, 1.4, 14))),
      h('button', { class: 'btn white', style: 'height:27px;padding:0 13px', onClick: () => run('export') }, '書き出し')));
}
function setPreset(n) { if (P().mode === 'ai' && PRESETS[n].mode === 'human') { switchToHuman(); if (n !== '標準編集') applyPreset(n); } else applyPreset(n); if (P().mode === 'ai' && !S.full.steps.length) resetFull(); refresh(); }

// ---------- レール ----------
LEFT.script = [scriptPanel, 312];
const RAIL = { media: ['素材', 'M2 4.5h4l1.2 1.5H14v6.5H2z'], script: ['台本', 'M4 2h8v12H4zM6 5h4M6 7.5h4M6 10h2.5'], fx: ['調整', 'M3 13l7-7M9 3l.6 1.4L11 5l-1.4.6L9 7l-.6-1.4L7 5l1.4-.6zM12.5 8.5l.4.9.9.4-.9.4-.4.9-.4-.9-.9-.4.9-.4z'], color: ['色調', 'M8 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM8 2v12M8 2a6 6 0 0 1 0 12'], audio: ['音声', 'M3 3v10M8 3v10M13 3v10M1.5 10h3M6.5 6h3M11.5 8.5h3'], text: ['テキスト', 'M3 3.5h10M8 3.5v9M6 12.5h4'], cap: ['文字', 'M2 3.5h12v9H2zM4.5 9h3M9 9h2.5M4.5 10.8h7'],
  board: ['構成', 'M2 3h5v4.5H2zM9 3h5v4.5H9zM2 9.5h5V13H2zM9 9.5h5V13H9z'], ai: ['AI', 'M8 2v2.2M8 11.8V14M2 8h2.2M11.8 8H14M5 5l1.2 1.2M9.8 9.8 11 11M11 5 9.8 6.2M6.2 9.8 5 11'], check: ['確認', 'M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4zM5.8 8l1.6 1.6L10.5 6.5'], ws: ['配置', 'M2 3h12v10H2zM6 3v10M6 8h8'] };
function railClick(k) {
  if (k === 'ai') { S.ui.right = S.ui.right === 'ai' ? null : (S.review ? 'review' : 'ai'); if (S.ui.right === 'ai' && S.review) closeReview(false); }
  else if (k === 'board') { if (P().mode !== 'ai') return setPreset('完全AI制作'); S.ui.left = S.ui.left === 'board' ? null : 'board'; }
  else S.ui.left = S.ui.left === k ? null : k;
  layout(); refresh();
}
function renderRail() {
  const mk = k => { const cur = { color: 'fx', audio: 'fx', text: 'cap' }[S.ui.left] || S.ui.left; const onL = k === 'ai' ? (S.ui.right === 'ai' || S.ui.right === 'review') : k === 'board' ? P().mode === 'ai' && S.ui.left === 'board' : cur === k; const isAi = k === 'ai' || k === 'board';
    return h('button', { class: (onL ? 'on' : '') + (isAi ? ' ai' : ''), title: RAIL[k][0], 'aria-pressed': String(onL), onClick: () => railClick(k) }, icon(RAIL[k][1], 18), h('span', {}, RAIL[k][0]), k === 'check' && checkCount() > 0 && h('span', { class: 'badge' }), k === 'ai' && S.assist?.cands?.length > 0 && h('span', { class: 'badge', style: 'background:var(--pu)' })); };
  el.rail.replaceChildren(...['media', 'script', 'cap', 'fx', 'board', 'ai'].map(mk), h('div', { style: 'flex:1' }), mk('check'));
}

// ---------- メニュー・モーダル・トースト ----------
function closePop() { document.querySelectorAll('.pop').forEach(n => n.remove()); window.removeEventListener('pointerdown', popDown, true); }
function popDown(e) { if (!e.target.closest('.pop')) closePop(); }
function placePop(pop, e, anchor) {
  document.body.append(pop); const r = pop.getBoundingClientRect(); let x, y;
  if (anchor || (e && e.type === 'click' && e.currentTarget?.getBoundingClientRect)) { const a = (anchor || e.currentTarget).getBoundingClientRect(); x = a.left; y = a.bottom + 4; if (y + r.height > innerHeight - 8) y = a.top - r.height - 4; } else { x = e.clientX; y = e.clientY; if (y + r.height > innerHeight - 8) y = e.clientY - r.height; }
  pop.style.left = clamp(x, 8, innerWidth - r.width - 8) + 'px'; pop.style.top = Math.max(8, y) + 'px';
  setTimeout(() => window.addEventListener('pointerdown', popDown, true));
}
on('menu', ({ e, items, anchor }) => { closePop(); placePop(h('div', { class: 'pop', role: 'menu' }, items.map(it => !it ? h('hr') : h('button', { class: 'mi ' + (it[4] || ''), role: 'menuitem', disabled: !!it[3], onClick: () => { closePop(); it[1]?.(); } }, it[0], it[2] && h('span', { class: 'kbd k' }, it[2])))), e, anchor); });
function modal({ title, body, buttons = [['閉じる']], cls = '', onClose }) {
  const close = () => { el.ov.replaceChildren(); onClose?.(); };
  const m = h('div', { class: 'scrim', onPointerdown: e => { if (e.target === e.currentTarget) close(); } }, h('div', { class: 'modal ' + cls, role: 'dialog', 'aria-label': title },
    title && h('h2', {}, title), h('div', { class: 'mb' }, body),
    buttons.length > 0 && h('div', { class: 'mf' }, buttons.map(([l, fn, c]) => h('button', { class: 'btn ' + (c || ''), onClick: async () => { if (fn && (await fn()) === false) return; close(); } }, l)))));
  el.ov.replaceChildren(m); queueMicrotask(() => m.querySelector('input,textarea,select,.btn.primary,.btn.white')?.focus());
  return { close, node: m };
}
on('modal', modal);
on('toast', ({ msg, kind }) => { const t = h('div', { class: 'toast ' + (kind || '') }, msg); el.toasts.append(t); while (el.toasts.children.length > 4) el.toasts.firstChild.remove(); setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3200); });

// ---------- ローカルAIの状態・外部通信 ----------
async function loadSys() { try { S.sys = await api.systemInfo(); S.comms = await api.comms(); } catch (e) { console.error(e); } refresh('header', 'left', 'right'); }
function openAiStatus(anchor) {
  closePop(); const s = S.sys || {}; const gb = n => (n / 1e9).toFixed(1) + ' GB';
  const row = (k, v, ok) => h('div', { class: 'row', style: 'gap:8px;font-size:11.5px;align-items:flex-start' }, h('span', { class: 'dot', style: { background: ok ? 'var(--green)' : 'var(--yellow)', marginTop: '5px' } }), h('span', { class: 'mute', style: 'width:78px;flex:none' }, k), h('span', { class: 'grow', style: 'user-select:text;line-height:1.5' }, v));
  const prog = S.ui.asrP;
  const pop = h('div', { class: 'pop wide' },
    h('div', { style: 'font-weight:600' }, 'ローカルAI'),
    h('div', { class: 'dim', style: 'font-size:11px;line-height:1.6' }, '解析・音声認識・編集計画はすべてこのPCの中で実行します。素材は外部に送信されません。'),
    row('映像処理', s.ffmpeg || 'ffmpeg が見つかりません', !!s.ffmpeg), row('GPU', s.gpu ? `${s.gpu}${s.nvenc ? '（NVENC 書き出し可）' : ''}` : '専用GPUなし（CPUで処理）', !!s.gpu),
    row('音声認識', s.whisper ? `Whisper small 導入済み（${gb(s.modelBytes)}）` : 'Whisper small 未導入', s.whisper),
    prog ? h('div', { class: 'col', style: 'gap:4px' }, h('div', { class: 'row put', style: 'font-size:11px' }, h('span', { class: 'spin' }), prog.phase === 'download' ? `モデルをダウンロード中… ${Math.round(prog.p * 100)}%` : `音声認識中… ${Math.round(prog.p * 100)}%`), h('div', { class: 'bar pu' }, h('i', { style: { width: prog.p * 100 + '%' } })))
      : s.whisper ? h('div', { class: 'row', style: 'justify-content:flex-end' }, btn('モデルを削除', async () => { closePop(); await api.removeWhisper(); await loadSys(); toast('音声認識モデルを削除しました'); }, { class: 'sm ghost' }))
        : h('div', { class: 'col', style: 'gap:6px' }, h('div', { class: 'mute', style: 'font-size:10.5px;line-height:1.6' }, '導入時に一度だけ、モデル（約0.5GB）を huggingface.co からダウンロードします。受信のみで、素材は送信しません。この通信は「外部通信の記録」に残ります。'), btn('音声認識モデルを導入', installWhisper, { class: 'sm', style: 'align-self:flex-end;color:var(--put);border-color:oklch(0.74 0.13 300 / 0.45)' })),
    row('LLM', s.llm?.ok ? (s.llm.models.length ? `Ollama：${s.llm.models.map(m => m.name).join('、')}` : 'Ollama は動作中ですがモデルがありません') : 'Ollama が見つかりません（構成の見出しづけ・言い換え・翻訳は使えません）', s.llm?.ok && s.llm.models.length > 0),
    h('div', { class: 'plabel', style: 'margin-top:2px' }, h('span', {}, '処理キュー'), h('span', {}, S.jobs.length ? `${S.jobs.length}件` : '待機中')),
    S.jobs.map(j => h('div', { class: 'row put', style: 'font-size:11px' }, h('span', { class: 'spin' }), h('span', { class: 'grow ell' }, j.label), j.p != null && h('span', { class: 'mono' }, Math.round(j.p * 100) + '%'))),
    h('div', { class: 'row', style: 'justify-content:flex-end' }, btn('再読み込み', async () => { closePop(); await loadSys(); openAiStatus(anchor); }, { class: 'sm ghost' })));
  placePop(pop, null, anchor);
}
async function installWhisper() {
  closePop(); toast('音声認識モデルをダウンロードしています…', 'ai'); S.ui.asrP = { phase: 'download', p: 0 }; refresh('header');
  try { await api.installWhisper(); toast('音声認識モデルを導入しました', 'ai'); } catch (e) { toast('導入に失敗しました：' + e.message, 'err'); }
  S.ui.asrP = null; await loadSys();
}
api.on('asr-progress', m => { if (m.phase === 'download') { if (/\.onnx/.test(m.file || '')) S.ui.asrP = { phase: 'download', p: m.p }; } else S.ui.asrP = { phase: 'transcribe', p: m.p }; const j = S.jobs.find(j => /字幕|解析/.test(j.label)); if (j && m.phase === 'transcribe') { const [i, n] = S.ui.asrBase || [0, 1]; j.p = (i + m.p) / n; } refresh('header'); if (m.phase === 'transcribe' && m.p >= 1) S.ui.asrP = null; });
api.on('comms', list => { S.comms = list; });
function openComms(anchor) {
  closePop();
  placePop(h('div', { class: 'pop wide' }, h('div', { style: 'font-weight:600' }, '外部通信の記録'), h('div', { class: 'dim', style: 'font-size:11px;line-height:1.6' }, 'このアプリが外部と通信した記録です。初期設定では外部送信を行いません。ローカルLLM（Ollama）との通信はこのPC内（127.0.0.1）だけです。'),
    S.comms.length ? S.comms.slice(0, 8).map(c => h('div', { class: 'col', style: 'gap:1px;font-size:11.5px;padding-top:6px;border-top:1px solid var(--line)' }, h('div', { class: 'row' }, h('span', { class: 'mono mute', style: 'font-size:10px' }, new Date(c.time).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })), h('span', { class: 'grow' }, c.what)), h('span', { class: 'mute', style: 'font-size:10.5px' }, `${c.to} · ${c.dir}`)))
      : h('div', { class: 'row', style: 'font-size:11.5px' }, h('span', { class: 'dot', style: 'background:var(--green)' }), '外部との通信はありません')), null, anchor);
}

// ---------- プロジェクトの保存・読み込み ----------
const serialize = () => JSON.stringify({ app: 'local-video-studio', v: 1, project: { ...P(), media: P().media.map(({ wave, sil, proxyP, missing, ...m }) => m) }, ui: { preset: S.ui.preset, left: S.ui.left, pps: S.pps } });
let saveTimer = 0;
function markDirty() { S.saved = false; clearTimeout(saveTimer); saveTimer = setTimeout(autosave, 1500); refresh('header'); }
on('dirty', markDirty);
async function autosave() { try { await api.writeText(S.filePath || await api.autosavePath(), serialize()); S.saved = true; S.savedAt = Date.now(); refresh('header'); } catch (e) { console.error(e); } }
async function saveAs() { const f = await api.pickSave({ title: 'プロジェクトを保存', defaultPath: P().name + '.lvs', filters: [{ name: 'Local Video Studio プロジェクト', extensions: ['lvs'] }] }); if (!f) return; S.filePath = f; await autosave(); toast('保存しました'); }
async function loadFrom(file, isAuto = false) {
  const j = JSON.parse(await api.readText(file)); if (j.app !== 'local-video-studio') throw new Error('このアプリのプロジェクトではありません');
  pause(); stopFull(); S.project = { ...newProject(), ...j.project }; S.filePath = isAuto ? null : file; S.sel = new Set(); S.selText = null; S.assist = null; S.review = null; S.t = 0; resetFull();
  for (const m of P().media) { m.wave = null; m.missing = !(await api.exists(m.path)); if (m.proxy && !(await api.exists(m.proxy))) m.proxy = null; if (!m.missing) analyze(m); }
  P().scenes.forEach(s => { s.status = 'done'; });
  resetHistory('プロジェクトを開く'); S.saved = true; S.savedAt = Date.now();
  applyPreset(P().mode === 'ai' ? '完全AI制作' : PRESETS[j.ui?.preset]?.mode === 'human' ? j.ui.preset : '標準編集'); queueMicrotask(() => { fit(); emit('seek'); });
  const miss = P().media.filter(m => m.missing).length; if (miss) toast(`${miss}件の素材が見つかりません（オフライン）`, 'err');
}
function newProj() { pause(); stopFull(); S.project = newProject(); S.filePath = null; S.sel = new Set(); S.selText = null; S.assist = null; S.review = null; S.t = 0; resetFull(); resetHistory(); applyPreset('標準編集'); S.pps = 12; markDirty(); emit('seek'); }

// ---------- 書き出し ----------
async function buildJob(o, out) {
  const p = P(); const vt = p.tracks.filter(t => t.kind === 'video' && !t.hidden).reverse(); const k = o.scale; const even = n => Math.round(n * k / 2) * 2;
  const from = o.range === 'io' ? (p.inPoint ?? 0) : 0, to = o.range === 'io' ? (p.outPoint ?? projectEnd()) : projectEnd();
  const video = vt.flatMap((t, li) => clipsOn(t.id).filter(c => c.kind === 'video' || c.kind === 'image').map(c => ({ path: media(c.mediaId).path, image: c.kind === 'image', in: c.in, start: c.start, dur: c.dur, grade: c.grade, xf: c.xf, fadeIn: li === 0 && false ? 0 : c.fadeIn, fadeOut: c.fadeOut, opacity: c.opacity })));
  const audio = p.tracks.filter(audible).flatMap(t => clipsOn(t.id).filter(c => c.kind === 'audio').map(c => ({ path: media(c.mediaId).path, in: c.in, start: c.start, dur: c.dur, gain: c.gain, fadeIn: c.fadeIn, fadeOut: c.fadeOut, denoise: t.denoise })));
  const texts = p.tracks.filter(t => !t.hidden && (t.kind === 'text' ? o.burnSubs : true)).flatMap((t, i) => clipsOn(t.id).filter(c => c.kind === 'text' && end(c) > from && c.start < to).map(c => ({ text: c.text, style: c.style, start: Math.max(c.start, from), dur: Math.min(end(c), to) - Math.max(c.start, from), layer: p.tracks.length - i })));
  const sprites = await exportSprites(from, to, even(p.width), even(p.height));
  return { width: even(p.width), height: even(p.height), fps: p.fps, from, to, video, audio, texts, sprites, encoder: o.encoder, quality: o.quality, out };
}
async function openExport() {
  if (!P().clips.length) return toast('タイムラインが空です');
  if (S.ui.dirBusy) return toast('AIが演出を考えている間は書き出せません。終わってからもう一度試してください。');
  pause(); const p = P(); const hasIO = p.inPoint != null || p.outPoint != null; const subs = clipsOn('T1').length;
  const o = { range: 'all', scale: 1, quality: 'std', encoder: S.sys?.nvenc ? 'h264_nvenc' : 'libx264', burnSubs: true, srt: false };
  const checks = await doChecks(); const offline = checks.filter(c => c.kind === 'offline');
  const sel = (key, opts) => h('select', { class: 'field', onChange: e => { o[key] = isNaN(e.target.value) ? e.target.value : Number(e.target.value); } }, opts.filter(Boolean).map(([v, l]) => h('option', { value: v, selected: v === o[key] }, l)));
  const line = (l, c) => h('label', { class: 'sl', style: 'grid-template-columns:110px 1fr' }, h('span', { class: 'dim' }, l), c);
  const chk = (key, l) => h('label', { class: 'row', style: 'font-size:11.5px;cursor:pointer' }, h('input', { type: 'checkbox', checked: o[key], onChange: e => { o[key] = e.target.checked; } }), l);
  modal({ title: '書き出し', body: [
    checks.length ? h('div', { class: 'warn' }, h('span', { class: 'dot', style: 'background:var(--yellow);margin-top:5px' }), h('div', { class: 'col grow', style: 'gap:2px' }, h('span', { style: 'font-weight:500' }, `書き出し前チェック：要確認 ${checks.length}件`), h('span', { class: 'dim' }, checks.slice(0, 3).map(c => c.title).join('、') + (checks.length > 3 ? ' ほか' : '')), h('button', { class: 'blue', style: 'align-self:flex-start', onClick: () => { el.ov.replaceChildren(); S.ui.left = 'check'; layout(); refresh(); } }, '確認パネルで見る')))
      : h('div', { class: 'row', style: 'font-size:11.5px' }, h('span', { class: 'dot', style: 'background:var(--green)' }), '書き出し前チェック：問題は見つかりませんでした'),
    line('範囲', sel('range', [['all', `全体（${mmss(projectEnd())}）`], hasIO && ['io', `イン点〜アウト点（${mmss((p.outPoint ?? projectEnd()) - (p.inPoint ?? 0))}）`]])),
    line('解像度', sel('scale', [[1, `${p.width}×${p.height}（プロジェクト設定）`], [2 / 3, `${Math.round(p.width * 2 / 3 / 2) * 2}×${Math.round(p.height * 2 / 3 / 2) * 2}`], [0.5, `${p.width / 2}×${p.height / 2}`]])),
    line('画質', sel('quality', [['std', '標準'], ['high', '高画質（ファイルは大きくなります）']])),
    line('エンコード', sel('encoder', [S.sys?.nvenc && ['h264_nvenc', 'H.264 · GPU（NVENC・高速）'], ['libx264', 'H.264 · CPU（x264）']])),
    h('div', { class: 'col', style: 'gap:6px;padding-left:118px' }, subs > 0 && chk('burnSubs', `字幕 ${subs}件を映像に焼き込む`), subs > 0 && chk('srt', '字幕を SRT ファイルでも保存する')),
    h('div', { class: 'mute', style: 'font-size:10.5px;line-height:1.6' }, 'MP4（H.264 / AAC）で保存します。書き出しは常に元の素材から行い、PCの外には送信しません。')
  ], buttons: [['キャンセル'], ['書き出す…', async () => {
    if (offline.length) { toast('オフラインの素材があるため書き出せません', 'err'); return false; }
    const out = await api.pickSave({ title: '書き出し先', defaultPath: p.name + '.mp4', filters: [{ name: 'MP4 動画', extensions: ['mp4'] }] }); if (!out) return false;
    setTimeout(async () => { try { runExport(await buildJob(o, out), o); } catch (e) { toast('書き出しの準備に失敗しました：' + e.message, 'err'); } }, 0);
  }, 'white']] });
}
async function runExport(jobSpec, o) {
  const bar = h('i', { style: { width: '0%' } }), pct = h('span', { class: 'mono' }, '0%'); let done = false;
  const m = modal({ title: '書き出し中', body: [h('div', { class: 'dim ell', style: 'user-select:text' }, jobSpec.out), h('div', { class: 'bar' }, bar), h('div', { class: 'row mute', style: 'justify-content:space-between;font-size:11px' }, h('span', {}, `${jobSpec.width}×${jobSpec.height} · ${jobSpec.encoder === 'h264_nvenc' ? 'GPU' : 'CPU'} · ${mmss(jobSpec.to - jobSpec.from)}`), pct)], buttons: [['中止', () => { api.cancelExport(); return false; }]], onClose: () => { if (!done) api.cancelExport(); } });
  S.ui.exportP = v => { bar.style.width = v * 100 + '%'; pct.textContent = Math.round(v * 100) + '%'; };
  const t0 = Date.now(); const r = await api.export(jobSpec); done = true; S.ui.exportP = null; m.close();
  if (r.ok) {
    saveTraining().catch(e => console.warn('training', e));
    if (o.srt) { try { await api.writeText(jobSpec.out.replace(/\.mp4$/i, '') + '.srt', toSrt()); } catch {} }
    modal({ title: '書き出しが完了しました', body: [h('div', { class: 'ell', style: 'user-select:text' }, r.out), h('div', { class: 'mute' }, `所要時間 ${secs((Date.now() - t0) / 1000)}秒`)], buttons: [['保存場所を開く', () => api.reveal(r.out)], ['閉じる', null, 'white']] });
    if (S.full.steps[8]) { S.full.steps[8].meta = '完了'; refresh('left'); }
  } else if (r.cancelled) toast('書き出しを中止しました');
  else modal({ title: '書き出しに失敗しました', body: [h('pre', { style: 'white-space:pre-wrap;user-select:text;font:11px var(--mono);color:var(--dim);margin:0;max-height:240px;overflow:auto' }, r.error)] });
}
api.on('export-progress', v => S.ui.exportP?.(v));

// ---------- コマンド ----------
const selEditable = () => group([...S.sel]).filter(id => clip(id) && editable(clip(id)));
const CMD = {
  import: ['素材を読み込む', 'Ctrl+I', async () => { const f = await api.pickMedia(); if (f?.length) { const a = await importPaths(f); if (a.length) { if (!S.ui.left && P().mode !== 'ai') { S.ui.left = 'media'; layout(); } refresh(); toast(`${a.length}件の素材を読み込みました`); } } }],
  export: ['書き出し', 'Ctrl+E', openExport],
  save: ['保存', 'Ctrl+S', async () => { if (!S.filePath) return saveAs(); await autosave(); toast('保存しました'); }],
  saveAs: ['名前を付けて保存', '', saveAs],
  open: ['プロジェクトを開く', 'Ctrl+O', async () => { const f = await api.pickOpen({ title: 'プロジェクトを開く', filters: [{ name: 'Local Video Studio プロジェクト', extensions: ['lvs'] }] }); if (f) try { await loadFrom(f); } catch (e) { toast('開けませんでした：' + e.message, 'err'); } }],
  new: ['新規プロジェクト', 'Ctrl+N', async () => { if (P().clips.length && (await api.confirm({ message: '新しいプロジェクトを始めますか？', detail: '現在のプロジェクトは自動保存されています。', buttons: ['新規作成', 'キャンセル'] })) !== 0) return; newProj(); }],
  undo: ['取り消す', 'Ctrl+Z', undo], redo: ['やり直す', 'Ctrl+Shift+Z', redo],
  play: ['再生・停止', 'Space', toggle],
  split: ['再生位置で分割', 'Ctrl+B', () => { const n = splitAt(S.t, S.sel.size ? [...S.sel] : null); if (n) commit('再生位置で分割'); else toast('再生位置にクリップがありません'); }],
  delete: ['選択したクリップを削除', 'Delete', () => { if (deleteClips([...S.sel])) commit('クリップを削除'); }],
  rippleDelete: ['リップル削除（詰める）', 'Shift+Delete', () => { const ids = selEditable(); if (!ids.length) return; const a = Math.min(...ids.map(id => clip(id).start)), b = Math.max(...ids.map(id => end(clip(id)))); rippleDelete(a, b); S.sel = new Set(); S.t = Math.min(S.t, a); commit('リップル削除'); emit('seek'); }],
  selectAll: ['すべて選択', 'Ctrl+A', () => { S.sel = new Set(P().clips.filter(editable).map(c => c.id)); refresh('timeline'); }],
  marker: ['マーカーを追加', 'M', () => { addMarker(S.t); commit('マーカーを追加'); }],
  inPoint: ['イン点を設定', 'I', () => { P().inPoint = frame(S.t); if (P().outPoint != null && P().outPoint <= P().inPoint) P().outPoint = null; commit('イン点を設定'); }],
  outPoint: ['アウト点を設定', 'O', () => { P().outPoint = frame(S.t); if (P().inPoint != null && P().inPoint >= P().outPoint) P().inPoint = null; commit('アウト点を設定'); }],
  clearIO: ['イン点・アウト点を解除', 'Alt+X', () => { P().inPoint = P().outPoint = null; commit('イン点・アウト点を解除'); }],
  silence: ['AI：無音を検出', 'Alt+S', () => detectSilence()],
  captions: ['AI：字幕を生成', 'Alt+C', () => generateCaptions()],
  review: ['AI：候補を比較して確認', 'Alt+Enter', () => { if (S.assist?.cands?.length) openReview(S.review?.index || 0); else toast('レビューする候補がありません。先に無音を検出してください'); }],
  askAi: ['AIに依頼…', 'Ctrl+J', () => { if (S.review) closeReview(false); S.ui.right = 'ai'; layout(); refresh(); requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('ai-request')?.focus())); }],
  fullAi: ['完全AI制作を開く', '', () => setPreset('完全AI制作')],
  aiStatus: ['ローカルAIの状態', '', () => openAiStatus(el.header.querySelector('.hchip.pill'))],
  check: ['書き出し前チェック', '', async () => { S.ui.left = 'check'; layout(); await doChecks(); refresh(); }],
  addSub: ['字幕を追加', '', () => { if (track('T1')?.locked) return; const c = addText('T1', S.t, 3, '字幕', 'sub'); S.sel = new Set([c.id]); S.selText = c.id; commit('字幕を追加'); emit('seek'); }],
  importSrt: ['SRT字幕を読み込む', '', async () => { const f = await api.pickOpen({ title: 'SRTを読み込む', filters: [{ name: '字幕', extensions: ['srt', 'vtt'] }] }); if (!f) return; const subs = parseSrt(await api.readText(f)); if (!subs.length) return toast('字幕を読み取れませんでした', 'err'); for (const s of subs) addText('T1', s.a, Math.max(0.3, s.b - s.a), s.text, 'sub'); commit(`SRT字幕 ${subs.length}件を読み込み`); }],
  exportSrt: ['SRT字幕を書き出す', '', async () => { const f = await api.pickSave({ title: 'SRTを書き出す', defaultPath: P().name + '.srt', filters: [{ name: 'SRT 字幕', extensions: ['srt'] }] }); if (f) { await api.writeText(f, toSrt()); toast('SRTを書き出しました'); } }],
  toggleLeft: ['左パネルを開閉', 'Ctrl+1', () => { S.ui.left = S.ui.left ? null : (P().mode === 'ai' ? 'board' : S.ui.lastLeft || 'media'); layout(); refresh(); }],
  toggleAi: ['AIパネルを開閉', 'Ctrl+3', () => railClick('ai')],
  fit: ['タイムライン全体を表示', 'Shift+Z', fit],
  palette: ['コマンドを検索', 'Ctrl+K', () => openPalette()]
};
const run = id => CMD[id]?.[2]();
on('cmd', run);
function openPalette() {
  let idx = 0, list = []; const box = h('div', { style: 'overflow-y:auto;padding:4px 0' });
  const inp = h('input', { placeholder: 'コマンドを検索、または「>」に続けてAIに依頼', 'aria-label': 'コマンドを検索', onInput: () => { idx = 0; draw(); }, onKeydown: e => { e.stopPropagation(); if (e.key === 'ArrowDown') { idx = Math.min(list.length - 1, idx + 1); draw(); e.preventDefault(); } else if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); draw(); e.preventDefault(); } else if (e.key === 'Enter') { e.preventDefault(); go(list[idx]); } else if (e.key === 'Escape') m.close(); } });
  const go = it => { if (!it) return; m.close(); it.run(); };
  const draw = () => { const q = inp.value.trim().toLowerCase();
    list = Object.entries(CMD).filter(([id]) => id !== 'palette').map(([id, c]) => ({ label: c[0], key: c[1], run: c[2] })).filter(c => !q || c.label.toLowerCase().includes(q));
    for (const n of Object.keys(PRESETS)) if (!q || ('ワークスペース：' + n).includes(q)) list.push({ label: 'ワークスペース：' + n, key: '', run: () => setPreset(n) });
    if (q) list.push({ label: `AIに依頼：「${inp.value.replace(/^>\s*/, '')}」`, key: '↵', ai: true, run: () => { const req = inp.value.replace(/^>\s*/, ''); S.ui.right = 'ai'; layout(); refresh(); askAi(req); } });
    if (inp.value.startsWith('>')) list = list.filter(x => x.ai);
    idx = clamp(idx, 0, Math.max(0, list.length - 1));
    box.replaceChildren(...list.map((c, i) => h('button', { class: 'it' + (i === idx ? ' on' : '') + (c.ai || /^AI/.test(c.label) ? ' put' : ''), onClick: () => go(c) }, c.label, c.key && h('span', { class: 'kbd k' }, c.key)))); box.children[idx]?.scrollIntoView({ block: 'nearest' }); };
  const m = modal({ title: '', body: [], buttons: [], cls: 'pal' }); const dlg = m.node.querySelector('.modal'); dlg.replaceChildren(inp, box); draw(); inp.focus();
}

// ---------- ショートカット ----------
window.addEventListener('keydown', e => {
  const t = e.target; const typing = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'range' && t.type !== 'checkbox';
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key; const ctrl = e.ctrlKey || e.metaKey;
  if (k === 'Escape') { if (document.querySelector('.pop')) return closePop(); if (el.ov.children.length) return el.ov.replaceChildren(); if (typing) return t.blur(); if (S.review) return closeReview(); if (S.sel.size || S.selText) { S.sel = new Set(); S.selText = null; refresh('timeline', 'left'); syncNow(true); } return; }
  if (el.ov.children.length) return;
  const hit = id => { e.preventDefault(); run(id); };
  if (ctrl) {
    if (k === 'z') return hit(e.shiftKey ? 'redo' : 'undo'); if (k === 'y') return hit('redo');
    if (k === 's') return hit(e.shiftKey ? 'saveAs' : 'save'); if (k === 'k') return hit('palette'); if (k === 'j') return hit('askAi');
    if (typing) return;
    const m = { o: 'open', n: 'new', i: 'import', e: 'export', b: 'split', a: 'selectAll', 1: 'toggleLeft', 3: 'toggleAi' }[k]; if (m) return hit(m); return;
  }
  if (e.altKey) { const m = { s: 'silence', c: 'captions', x: 'clearIO', Enter: 'review' }[k]; if (m) hit(m); return; }
  if (typing) return;
  if (S.review) { if (k === '\\' || e.code === 'IntlYen' || e.code === 'IntlRo' || e.code === 'Backslash') { e.preventDefault(); return reviewToggle(); } if (k === 'ArrowRight' || k === 'ArrowDown') { e.preventDefault(); return reviewNav(1); } if (k === 'ArrowLeft' || k === 'ArrowUp') { e.preventDefault(); return reviewNav(-1); } if (k === ' ') { e.preventDefault(); S.review.loop = !S.review.loop; return refresh('center'); } }
  const tool = { v: 'select', b: 'blade', r: 'ripple', t: 'roll', y: 'slip', u: 'slide' }[k];
  if (tool && !e.shiftKey) { S.tool = tool; return refresh('timeline'); }
  if (k === ' ') { e.preventDefault(); return toggle(); }
  if (k === 'j' || k === 'k' || k === 'l') return jkl(k);
  if (k === 'ArrowLeft') { e.preventDefault(); return step(e.shiftKey ? -10 : -1); } if (k === 'ArrowRight') { e.preventDefault(); return step(e.shiftKey ? 10 : 1); }
  if (k === 'ArrowUp') { e.preventDefault(); return jumpEdit(-1); } if (k === 'ArrowDown') { e.preventDefault(); return jumpEdit(1); }
  if (k === 'Home') { S.t = 0; return emit('seek'); } if (k === 'End') { S.t = projectEnd(); return emit('seek'); }
  if (k === 'Delete' || k === 'Backspace') return hit(e.shiftKey ? 'rippleDelete' : 'delete');
  if (k === 'm') return hit('marker'); if (k === 'i') return hit('inPoint'); if (k === 'o') return hit('outPoint');
  if (k === 's') { S.snap = !S.snap; return refresh('timeline'); }
  if (k === 'z' && e.shiftKey) return fit();
  if (k === '=' || k === '+' || k === ';') { S.pps = clamp(S.pps * 1.25, 2, 300); return refresh('timeline'); } if (k === '-') { S.pps = clamp(S.pps / 1.25, 2, 300); return refresh('timeline'); }
});

// ---------- ファイルのドロップ ----------
window.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
window.addEventListener('drop', async e => { const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return; e.preventDefault(); const scr = files.find(f => /\.(txt|md|csv)$/i.test(f.name)); if (scr && files.length === 1) { await openScriptFile(api.pathOf(scr)); return; } const lvsFile = files.find(f => /\.lvs$/i.test(f.name)); if (lvsFile) { try { await loadFrom(api.pathOf(lvsFile)); } catch (er) { toast('開けませんでした', 'err'); } return; } const a = await importPaths(files.map(f => api.pathOf(f)).filter(Boolean)); if (a.length) { if (!S.ui.left && P().mode !== 'ai') { S.ui.left = 'media'; layout(); } refresh(); toast(`${a.length}件の素材を読み込みました`); } });

// ---------- 起動 ----------
on('mode', () => { if (!S.full.steps.length) resetFull(); });
(async function init() {
  resetFull(); resetHistory(); layout(); refresh();
  await loadSys();
  try { const auto = await api.autosavePath(); if (await api.exists(auto)) { await loadFrom(auto, true); toast('前回の作業を復元しました'); } } catch (e) { console.warn('autosave', e); }
  window.__lvs = { S, P, run, importPaths, emit, refresh, directWithAi, openScriptFile, saveTraining };
})();
