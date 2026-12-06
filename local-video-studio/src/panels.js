// 左パネル：素材・効果・色調・音声・テキスト・字幕・確認・配置
import { h, icon, btn, S, P, api, uid, media, clip, track, clipsOn, end, projectEnd, group, editable, commit, restore, refresh, emit, toast, job, tc, mmss, secs, clamp, frame,
  placeMedia, addText, firstTrack, subWarnings, runChecks, xfOf } from './core.js';
import { syncNow } from './viewer.js';

// ---------- 素材の読み込み ----------
export async function importPaths(paths) {
  const added = [];
  for (const p of paths) {
    if (P().media.some(m => m.path === p)) continue;
    try {
      const info = await job('素材を解析', () => api.probe(p));
      const m = { id: uid('m'), ...info, thumb: '', wave: null, proxy: null, proxyP: null, missing: false, addedAt: Date.now(), folder: p.split(/[\\/]/).slice(-2, -1)[0] || '',
        // 権利情報は自動では判定できない。音楽らしい長い音声だけ「未確認」で始める。
        rights: info.kind === 'audio' && info.duration > 30 ? 'unknown' : 'ok' };
      m.dup = P().media.some(o => o.size === m.size && Math.abs(o.duration - m.duration) < 0.05 && o.kind === m.kind);
      P().media.push(m); added.push(m); refresh('left', 'center');
    } catch (e) { toast(`読み込めません：${p.split(/[\\/]/).pop()}`, 'err'); console.error(e); }
  }
  (async () => { for (const m of added) await analyze(m); })();
  if (added.length) { S.saved = false; emit('dirty'); }
  return added;
}
export async function analyze(m) {
  try { if (m.kind !== 'audio') { m.thumb = await api.thumb(m.path, m.kind === 'image' ? 0 : Math.min(1, m.duration / 3), 240); refresh('left', 'timeline', 'center'); } } catch {}
  if (m.needsProxy && !m.proxy) job(`プロキシを作成：${m.name}`, async () => { try { m.proxyP = 0; m.proxy = await api.makeProxy(m.path, m.id + '_' + m.size); } catch (e) { toast('プロキシを作成できません：' + m.name, 'err'); } m.proxyP = null; refresh('left'); emit('seek'); });
  if (m.hasAudio && !m.wave) await job(`波形を解析：${m.name}`, async () => { try { m.wave = await api.waveform(m.path); refresh('timeline'); } catch {} });
}
api.on('proxy-progress', ({ id, p }) => { const m = P().media.find(x => id.startsWith(x.id)); if (m) { m.proxyP = p; refresh('left'); } });

export function appendMedia(m) {
  const tr = m.kind === 'audio' ? firstTrack('audio', m.duration > 30 ? 'A2' : 'A3') : firstTrack('video', 'V1'); if (!tr) return toast('配置できるトラックがありません');
  const at = clipsOn(tr.id).reduce((x, c) => Math.max(x, end(c)), 0);
  const ids = placeMedia(m, at, m.kind === 'audio' ? { aTrack: tr.id } : { vTrack: tr.id });
  if (ids.length) { S.sel = new Set(ids); S.t = at; commit(`${m.name} を末尾に追加`); emit('seek'); }
}

const head = (title, extra, count) => h('div', { class: 'phead' }, h('span', {}, title), count != null && h('span', { class: 'mute', style: 'font-weight:400' }, count),
  h('div', { class: 'row', style: { marginLeft: 'auto', gap: '2px' } }, extra, h('button', { class: 'iconbtn sm', title: 'パネルを閉じる（Ctrl+1）', 'aria-label': 'パネルを閉じる', onClick: () => { S.ui.left = null; emit('layout'); refresh(); } }, '«')));
const targets = kinds => group([...S.sel]).map(clip).filter(c => c && kinds.includes(c.kind) && editable(c));
function slider(label, value, min, max, stepV, fmt, onInput, commitLabel) {
  const out = h('span', { class: 'mono dim', style: 'text-align:right;font-size:10.5px' }, fmt(value));
  return h('label', { class: 'sl' }, h('span', { class: 'dim' }, label), h('input', { type: 'range', min, max, step: stepV, value, onInput: e => { const v = Number(e.target.value); out.textContent = fmt(v); onInput(v); refresh('timeline'); syncNow(true); }, onChange: () => commit(commitLabel) }), out);
}

// ---------- 素材 ----------
function mediaPanel() {
  const all = P().media, ui = S.ui; const cnt = k => all.filter(m => m.kind === k).length;
  const used = new Set(P().clips.map(c => c.mediaId));
  let list = all.filter(m => (ui.mediaFilter === 'all' || ui.mediaFilter === m.kind || (ui.mediaFilter === 'dup' && m.dup) || (ui.mediaFilter === 'rights' && m.rights !== 'ok') || (ui.mediaFilter === 'unused' && !used.has(m.id)) || ui.mediaFilter === 'f:' + m.folder) && (!ui.mediaQuery || m.name.toLowerCase().includes(ui.mediaQuery.toLowerCase())));
  const sort = ui.mediaSort || 'added'; list = [...list].sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'ja') : sort === 'dur' ? b.duration - a.duration : a.addedAt - b.addedAt);
  const chip = (id, label) => h('button', { class: 'chip' + (ui.mediaFilter === id ? ' on' : ''), onClick: () => { ui.mediaFilter = id; refresh('left'); } }, label);
  const folders = [...new Set(all.map(m => m.folder))].filter(Boolean);
  const binRow = (id, label, n, dot) => h('button', { class: 'lrow' + (ui.mediaFilter === id ? ' on' : ''), style: 'padding:4px 8px;justify-content:space-between;width:100%;font-size:11.5px', onClick: () => { ui.mediaFilter = ui.mediaFilter === id ? 'all' : id; refresh('left'); } }, h('span', { class: 'row', style: 'gap:6px' }, dot && h('span', { class: 'dot', style: { background: 'var(--yellow)' } }), label), h('span', { class: 'mute' }, n));
  const row = m => {
    const meta = m.proxyP != null ? `プロキシ作成中 ${Math.round(m.proxyP * 100)}%` : m.missing ? 'オフライン' : m.kind === 'image' ? '—' : mmss(m.duration);
    const dot = h('button', { class: 'dot', style: { background: m.rights === 'ok' ? 'var(--green)' : 'var(--yellow)', width: '8px', height: '8px' }, title: (m.rights === 'ok' ? '権利情報：確認済み' : '権利情報：未確認') + '（クリックで切り替え）', 'aria-label': '権利情報', onClick: e => { e.stopPropagation(); m.rights = m.rights === 'ok' ? 'unknown' : 'ok'; S.saved = false; emit('dirty'); refresh('left', 'right'); } });
    const common = { draggable: true, title: `${m.name}\n${m.kind === 'audio' ? '' : `${m.width}×${m.height} · `}${m.vcodec || m.acodec}\nダブルクリックで末尾に追加`, tabindex: 0,
      onDragstart: e => { ui.dragMedia = m.id; e.dataTransfer.setData('text/plain', m.name); e.dataTransfer.effectAllowed = 'copy'; }, onDragend: () => { ui.dragMedia = null; },
      onClick: () => { ui.mediaSel = m.id; refresh('left'); }, onDblclick: () => appendMedia(m), onKeydown: e => { if (e.key === 'Enter') appendMedia(m); },
      onContextmenu: e => { e.preventDefault(); emit('menu', { e, items: [['タイムラインの末尾に追加', () => appendMedia(m)], [m.rights === 'ok' ? '権利情報を未確認に戻す' : '権利情報を確認済みにする', () => { m.rights = m.rights === 'ok' ? 'unknown' : 'ok'; refresh('left', 'right'); }], ['保存場所を開く', () => api.reveal(m.path)], null,
        ['プロジェクトから外す', () => { if (used.has(m.id)) return toast('タイムラインで使用中の素材は外せません'); P().media = P().media.filter(x => x !== m); S.saved = false; refresh('left'); }]] }); } };
    const th = h('div', { class: 'thumb', style: m.thumb ? { backgroundImage: `url(${m.thumb})` } : m.kind === 'audio' ? { background: 'linear-gradient(160deg, oklch(0.34 0.04 200), oklch(0.22 0.01 260))' } : null });
    if (ui.mediaView === 'grid') return h('div', { ...common, class: 'lrow' + (ui.mediaSel === m.id ? ' on' : ''), style: 'flex-direction:column;align-items:stretch;gap:4px;padding:5px' }, (th.style.width = '100%', th.style.height = 'auto', th.style.aspectRatio = '16/9', th), h('div', { class: 'row', style: 'gap:5px' }, h('span', { class: 'ell grow', style: 'font-size:11px' }, m.name), dot));
    return h('div', { ...common, class: 'lrow' + (ui.mediaSel === m.id ? ' on' : '') }, th, h('div', { class: 'col grow', style: 'gap:1px' }, h('span', { class: 'ell', style: 'font-size:11.5px' }, m.name), h('span', { class: 'mono mute', style: 'font-size:10px' }, meta)), !used.has(m.id) ? null : h('span', { class: 'mute', style: 'font-size:9.5px' }, '使用中'), dot);
  };
  return [
    head('素材', [
      h('button', { class: 'iconbtn sm' + (ui.mediaView === 'grid' ? ' on' : ''), title: 'グリッド表示', 'aria-label': 'グリッド表示', onClick: () => { ui.mediaView = 'grid'; refresh('left'); } }, icon('M1.5 1.5h4v4h-4zM6.5 1.5h4v4h-4zM1.5 6.5h4v4h-4zM6.5 6.5h4v4h-4z', 12, 1.2, 12)),
      h('button', { class: 'iconbtn sm' + (ui.mediaView === 'list' ? ' on' : ''), title: 'リスト表示', 'aria-label': 'リスト表示', onClick: () => { ui.mediaView = 'list'; refresh('left'); } }, icon('M1.5 2.5h9M1.5 6h9M1.5 9.5h9', 12, 1.2, 12))], all.length),
    h('div', { style: 'padding:10px 10px 6px;display:flex;flex-direction:column;gap:8px' },
      h('input', { class: 'field', type: 'search', placeholder: '素材を検索', 'aria-label': '素材を検索', value: ui.mediaQuery, onInput: e => { ui.mediaQuery = e.target.value; const pos = e.target.selectionStart; refresh('left'); requestAnimationFrame(() => { const i = document.querySelector('#left input[type=search]'); i?.focus(); i?.setSelectionRange(pos, pos); }); } }),
      h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, chip('all', 'すべて'), chip('video', `動画 ${cnt('video')}`), chip('audio', `音声 ${cnt('audio')}`), chip('image', `画像 ${cnt('image')}`))),
    all.length > 0 && h('div', { style: 'padding:2px 6px 8px;display:flex;flex-direction:column;border-bottom:1px solid var(--line)' },
      folders.slice(0, 5).map(f => binRow('f:' + f, '▸ ' + f, all.filter(m => m.folder === f).length)),
      h('div', { class: 'put', style: 'padding:8px 8px 3px;font-size:10.5px' }, '自動分類 · ローカル'),
      binRow('unused', '未使用', all.filter(m => !used.has(m.id)).length),
      binRow('rights', '権利情報が未確認', all.filter(m => m.rights !== 'ok').length, true),
      binRow('dup', '重複の可能性', all.filter(m => m.dup).length, true)),
    h('div', { class: 'pscroll', style: ui.mediaView === 'grid' ? 'padding:6px;display:grid;grid-template-columns:1fr 1fr;gap:4px;align-content:start' : 'padding:6px;display:flex;flex-direction:column' },
      list.length ? list.map(row) : h('div', { class: 'empty', style: 'grid-column:1/-1' }, all.length ? '条件に合う素材がありません' : ['素材がまだありません。', h('br'), '「読み込み ＋」またはファイルをドロップしてください。'])),
    h('div', { class: 'row mute', style: 'height:30px;flex:none;justify-content:space-between;padding:0 12px;border-top:1px solid var(--line);font-size:11px' },
      h('button', { onClick: e => emit('menu', { e, items: [['追加日', 'added'], ['名前', 'name'], ['長さ', 'dur']].map(([l, v]) => [l, () => { ui.mediaSort = v; refresh('left'); }]) }) }, `並び替え：${{ added: '追加日', name: '名前', dur: '長さ' }[sort]} ▾`),
      h('button', { style: 'color:var(--tx)', onClick: () => emit('cmd', 'import') }, '読み込み ＋'))
  ];
}

// ---------- 効果・色調・音声 ----------
const hint = t => h('div', { class: 'empty' }, t);
function fxPanel() {
  const cs = targets(['video', 'image', 'audio']); const c = cs[0];
  return [head('効果'), !c ? hint('タイムラインでクリップを選ぶと、フェードと不透明度を調整できます。') : h('div', { class: 'psec' },
    h('div', { class: 'plabel' }, h('span', {}, 'フェード・不透明度')),
    slider('フェードイン', c.fadeIn || 0, 0, 3, 0.1, v => v.toFixed(1) + '秒', v => cs.forEach(o => { o.fadeIn = Math.min(v, o.dur / 2); }), 'フェードインを変更'),
    slider('フェードアウト', c.fadeOut || 0, 0, 3, 0.1, v => v.toFixed(1) + '秒', v => cs.forEach(o => { o.fadeOut = Math.min(v, o.dur / 2); }), 'フェードアウトを変更'),
    cs.some(o => o.kind !== 'audio') && slider('不透明度', c.opacity ?? 1, 0, 1, 0.05, v => Math.round(v * 100) + '%', v => cs.forEach(o => { if (o.kind !== 'audio') o.opacity = v; }), '不透明度を変更'),
    h('div', { class: 'mute', style: 'font-size:10.5px;line-height:1.6' }, '映像のフェードは下のトラックとのクロスフェード、音声のフェードは音量に適用されます。'))];
}
function colorPanel() {
  const cs = targets(['video', 'image']); const c = cs[0]; const g = c?.grade;
  const s = (label, key) => slider(label, g[key] ?? 1, 0.5, 1.5, 0.01, v => (v >= 1 ? '+' : '−') + Math.abs(Math.round((v - 1) * 100)), v => cs.forEach(o => { o.grade[key] = v; }), `${label}を変更`);
  return [head('色調'), !c ? hint('映像クリップを選ぶと、明るさ・コントラスト・彩度を調整できます。') : h('div', { class: 'psec' },
    h('div', { class: 'plabel' }, h('span', {}, '色'), h('button', { class: 'blue', onClick: () => { cs.forEach(o => { o.grade = { brightness: 1, contrast: 1, saturation: 1 }; }); commit('色調をリセット'); syncNow(); } }, 'リセット')),
    s('明るさ', 'brightness'), s('コントラスト', 'contrast'), s('彩度', 'saturation'))];
}
const lufs = {};
function audioPanel() {
  const cs = targets(['audio']); const c = cs[0]; const m = c && media(c.mediaId);
  return [head('音声'),
    !c ? hint('音声クリップを選ぶと、音量を調整できます。') : h('div', { class: 'psec' },
      h('div', { class: 'plabel' }, h('span', {}, '音量')),
      slider('音量', c.gain || 0, -30, 12, 1, v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + ' dB', v => cs.forEach(o => { o.gain = v; }), '音量を変更'),
      h('div', { class: 'row', style: 'justify-content:space-between' }, h('span', { class: 'dim', style: 'font-size:11.5px' }, lufs[m.id] != null ? `素材のラウドネス ${lufs[m.id].toFixed(1)} LUFS（−14 LUFS 基準で ${(lufs[m.id] + 14 >= 0 ? '+' : '−') + Math.abs(lufs[m.id] + 14).toFixed(1)}）` : '素材のラウドネス：未計測'),
        btn('計測', async () => { try { lufs[m.id] = await job('ラウドネスを計測', () => api.loudness(m.path)); } catch (e) { toast('計測できませんでした', 'err'); } refresh('left'); }, { class: 'sm' })),
      c.gain > 0 && h('div', { class: 'mute', style: 'font-size:10.5px' }, '0 dB を超える増幅はプレビューでは反映されず、書き出しで適用されます。')),
    h('div', { class: 'psec' }, h('div', { class: 'plabel' }, h('span', {}, 'トラック')),
      P().tracks.filter(t => t.kind === 'audio').map(t => h('div', { class: 'row', style: 'font-size:11.5px' }, h('span', { class: 'mono', style: 'font-weight:600;width:22px' }, t.id), h('span', { class: 'dim grow ell' }, t.label),
        h('button', { class: 'chip' + (t.denoise ? ' on' : ''), title: 'ノイズ除去（書き出し時に適用）', onClick: () => { t.denoise = !t.denoise; commit(`${t.id} ノイズ除去を${t.denoise ? 'オン' : 'オフ'}`); } }, 'ノイズ除去'),
        h('button', { class: 'chip' + (t.muted ? ' on' : ''), onClick: () => { t.muted = !t.muted; commit(`${t.id} ミュート`); syncNow(); } }, 'ミュート'))),
      h('div', { class: 'mute', style: 'font-size:10.5px;line-height:1.6' }, 'ノイズ除去はプレビューでは聞こえず、書き出した動画に適用されます。'))];
}

// ---------- テキスト・字幕 ----------
function textPanel() {
  const add = (label, style, text, dur) => h('button', { class: 'lrow', style: 'width:100%;padding:8px 10px;border:1px solid var(--line2);gap:10px', onClick: () => { const tr = firstTrack('video', 'V3'); if (!tr) return toast('テロップ用のトラックがロックされています'); const c = addText(tr.id, S.t, dur, text, style); S.sel = new Set([c.id]); S.selText = c.id; commit(`${label}を追加`); emit('seek'); } },
    h('span', { style: `font-weight:${style === 'title' || style === 'name' ? 700 : 500};font-size:${style === 'title' ? 15 : 12}px;${style !== 'title' ? 'background:oklch(0 0 0 / 0.5);padding:1px 8px;border-radius:2px' : ''}` }, text), h('span', { class: 'mute', style: 'margin-left:auto;font-size:10.5px' }, label));
  return [head('テキスト'), h('div', { class: 'psec' }, h('div', { class: 'plabel' }, h('span', {}, '再生位置に追加（V3 テロップ）')), add('タイトル', 'title', 'タイトル', 4), add('名前テロップ', 'name', '名前：山田', 5), add('下部テロップ', 'lower', 'ここにテロップ', 4)),
    h('div', { class: 'empty', style: 'text-align:left' }, '追加したテキストは、プレビュー上でクリックして選択、ダブルクリックで直接編集、ドラッグで移動できます。')];
}
const srtTime = t => { const ms = Math.round(t * 1000); const p = (n, l = 2) => String(n).padStart(l, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms % 3600000 / 60000))}:${p(Math.floor(ms % 60000 / 1000))},${p(ms % 1000, 3)}`; };
export const toSrt = () => clipsOn('T1').map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(end(c))}\n${c.text}\n`).join('\n');
export function parseSrt(s) {
  const out = []; for (const b of s.replace(/\r/g, '').split(/\n\n+/)) { const m = b.match(/(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)\n([\s\S]+)/); if (!m) continue; const n = m.slice(1, 9).map(Number); out.push({ a: n[0] * 3600 + n[1] * 60 + n[2] + n[3] / 1000, b: n[4] * 3600 + n[5] * 60 + n[6] + n[7] / 1000, text: m[9].trim().replace(/<[^>]+>/g, '') }); }
  return out;
}
function capPanel() {
  const subs = clipsOn('T1'); const locked = track('T1')?.locked;
  const row = c => { const w = subWarnings(c); const on = S.selText === c.id;
    return h('div', { class: 'lrow' + (on ? ' on' : ''), style: 'align-items:flex-start;padding:6px 8px;gap:8px', onClick: e => { if (e.target.tagName === 'TEXTAREA' && on) return; S.t = c.start; S.selText = c.id; S.sel = new Set([c.id]); emit('seek'); refresh('left', 'timeline'); } },
      h('span', { class: 'mono mute', style: 'font-size:10px;width:52px;flex:none;padding-top:3px' }, tc(c.start, false).slice(3), c.ai && S.aiMarks !== 'hidden' && h('span', { class: 'put', title: 'AIが生成' }, ' ◆')),
      h('div', { class: 'col grow', style: 'gap:3px' },
        h('textarea', { class: 'field', rows: Math.max(1, String(c.text).split('\n').length), style: 'padding:3px 6px;resize:none;line-height:1.5;background:transparent;border-color:transparent;font-size:11.5px', 'aria-label': '字幕テキスト', disabled: locked, value: c.text, onFocus: e => { e.target.style.borderColor = 'var(--line2)'; }, onBlur: e => { e.target.style.borderColor = 'transparent'; }, onChange: e => { c.text = e.target.value; commit('字幕を編集'); emit('seek'); }, onKeydown: e => e.stopPropagation() }),
        w.length > 0 && h('span', { style: 'font-size:10.5px;color:var(--yellow);padding-left:6px' }, w.join(' ／ '))),
      h('button', { class: 'iconbtn sm', title: 'この字幕を削除', 'aria-label': '字幕を削除', disabled: locked, onClick: e => { e.stopPropagation(); P().clips = P().clips.filter(x => x !== c); commit('字幕を削除'); } }, '×')); };
  const asr = S.sys?.whisper;
  return [head('字幕', null, subs.length),
    h('div', { class: 'psec' },
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
        btn(['AIで生成 ', h('span', { class: 'kbd' }, 'Alt+C')], () => emit('cmd', 'captions'), { class: 'sm', style: 'color:var(--put);border-color:oklch(0.74 0.13 300 / 0.45)' }),
        btn('＋ 追加', () => { if (locked) return toast('T1 はロックされています'); const c = addText('T1', S.t, 3, '字幕', 'sub'); S.selText = c.id; S.sel = new Set([c.id]); commit('字幕を追加'); emit('seek'); }, { class: 'sm' }),
        btn('SRT読み込み', () => emit('cmd', 'importSrt'), { class: 'sm' }), btn('SRT書き出し', () => emit('cmd', 'exportSrt'), { class: 'sm', disabled: !subs.length })),
      !asr && h('div', { class: 'warn' }, h('span', { class: 'dot', style: 'background:var(--yellow);margin-top:5px' }), h('span', {}, '音声認識モデルが未導入です。ヘッダーの「ローカルAI」から導入すると、字幕を自動生成できます。'))),
    h('div', { class: 'pscroll', style: 'padding:6px' }, subs.length ? subs.map(row) : hint('字幕はまだありません。「AIで生成」か「＋ 追加」で作成します。'))];
}

// ---------- 確認（書き出し前チェック・履歴） ----------
let checks = null;
export async function doChecks() { checks = await runChecks(); refresh('left', 'rail'); return checks; }
export const checkCount = () => checks?.filter(c => c.level !== 'ok').length || 0;
function checkPanel() {
  const hist = S.history.map((x, i) => ({ ...x, i })).reverse();
  return [head('確認'),
    h('div', { class: 'psec' }, h('div', { class: 'plabel' }, h('span', {}, '書き出し前チェック'), h('button', { class: 'blue', onClick: doChecks }, checks ? '再チェック' : 'チェックを実行')),
      !checks ? h('div', { class: 'mute', style: 'font-size:11px;line-height:1.6' }, '権利未確認の素材、字幕のはみ出し、黒フレーム、オフラインの素材を一覧にします。')
        : !checks.length ? h('div', { class: 'row', style: 'font-size:11.5px' }, h('span', { class: 'dot', style: 'background:var(--green)' }), '問題は見つかりませんでした')
          : checks.map(c => h('button', { class: 'lrow', style: 'width:100%;align-items:flex-start;text-align:left;gap:8px', onClick: () => { if (c.t != null) { S.t = c.t; emit('seek'); } if (c.clipId && clip(c.clipId)) { S.sel = new Set([c.clipId]); S.selText = c.clipId; refresh('timeline'); emit('seek'); } if (c.mediaId && c.kind === 'rights') { S.ui.left = 'media'; S.ui.mediaFilter = 'rights'; emit('layout'); refresh(); } } },
            h('span', { class: 'dot', style: { background: c.level === 'error' ? 'var(--red)' : 'var(--yellow)', marginTop: '5px' } }), h('div', { class: 'col grow', style: 'gap:1px' }, h('span', { style: 'font-size:11.5px' }, c.title), h('span', { class: 'mute', style: 'font-size:10.5px;line-height:1.5' }, c.detail))))),
    h('div', { class: 'plabel', style: 'padding:10px 12px 4px' }, h('span', {}, '履歴（人間とAIの操作）'), h('span', { class: 'mono' }, `${S.hIndex + 1} / ${S.history.length}`)),
    h('div', { class: 'pscroll', style: 'padding:0 6px 6px' }, hist.map(x => h('button', { class: 'lrow' + (x.i === S.hIndex ? ' on' : ''), style: `width:100%;text-align:left;gap:8px;${x.i > S.hIndex ? 'opacity:0.45' : ''}`, title: 'この時点に戻す', onClick: () => restore(x.i) },
      h('span', { class: 'mono mute', style: 'font-size:10px' }, new Date(x.time).toTimeString().slice(0, 5)), h('span', { class: 'grow ell' + (x.actor === 'ai' ? ' put' : ''), style: 'font-size:11.5px' }, x.label), x.actor === 'ai' && h('span', { class: 'put', style: 'font-size:9.5px' }, 'AI'))))];
}

// ---------- 配置（ワークスペース） ----------
export const PRESETS = { '標準編集': { left: 'media', right: null, mode: 'human' }, 'プレビュー重視': { left: null, right: null, mode: 'human' }, 'AIアシスト': { left: null, right: 'ai', mode: 'human' }, '完全AI制作': { left: 'board', right: 'log', mode: 'ai' } };
export function applyPreset(name) { const p = PRESETS[name]; if (!p) return; S.ui.preset = name; S.ui.left = p.left; S.ui.right = p.right; if (P().mode !== p.mode) { P().mode = p.mode; emit('mode'); } emit('layout'); refresh(); }
function wsPanel() {
  const desc = { '標準編集': '素材パネル＋プレビュー＋タイムライン', 'プレビュー重視': 'パネルをすべて閉じて、プレビューを最大に', 'AIアシスト': '右にAIパネルを開いて、候補を確認しながら編集', '完全AI制作': '制作指示・ストーリーボード・実行履歴を表示' };
  return [head('配置'), h('div', { class: 'psec' }, h('div', { class: 'plabel' }, h('span', {}, 'ワークスペース')), Object.keys(PRESETS).map(n => h('button', { class: 'lrow' + (S.ui.preset === n ? ' on' : ''), style: 'width:100%;text-align:left;padding:8px 10px;flex-direction:column;align-items:flex-start;gap:2px', onClick: () => applyPreset(n) }, h('span', { style: 'font-weight:500' }, n), h('span', { class: 'mute', style: 'font-size:10.5px' }, desc[n]))))];
}

// 映像の配置（全画面／ワイプ）。小さくした映像はプレビュー上でドラッグして動かせる。
const WIPE = 0.3, EDGE = 0.03;
const PLACES = [['全画面', 0.5, 0.5, 1], ['右下', 1 - EDGE - WIPE / 2, 1 - EDGE - WIPE / 2, WIPE], ['左下', EDGE + WIPE / 2, 1 - EDGE - WIPE / 2, WIPE], ['右上', 1 - EDGE - WIPE / 2, EDGE + WIPE / 2, WIPE], ['左上', EDGE + WIPE / 2, EDGE + WIPE / 2, WIPE], ['左半分', 0.25, 0.5, 0.5], ['右半分', 0.75, 0.5, 0.5]];
function placeSec(cs) {
  const x = xfOf(cs[0]); const near = (a, b) => Math.abs(a - b) < 0.005;
  const setAll = (fn, label) => { cs.forEach(o => { o.xf = { ...xfOf(o) }; fn(o.xf); }); if (label) commit(label); else { refresh('timeline'); syncNow(true); } };
  const sl = (label, key, min, max, fmt) => slider(label, x[key], min, max, 0.01, fmt, v => setAll(f => { f[key] = v; }), '映像の配置を変更');
  return h('div', { class: 'psec' }, h('div', { class: 'plabel' }, h('span', {}, '配置（映像を重ねる）'), h('span', {}, `${cs.length}クリップ`)),
    h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, PLACES.map(([n, px, py, ps]) => h('button', { class: 'chip' + (near(x.x, px) && near(x.y, py) && near(x.s, ps) ? ' on' : ''), onClick: () => setAll(f => { f.x = px; f.y = py; f.s = ps; }, `映像を「${n}」に配置`) }, n))),
    sl('大きさ', 's', 0.1, 1, v => Math.round(v * 100) + '%'), sl('横位置', 'x', 0, 1, v => Math.round(v * 100) + '%'), sl('縦位置', 'y', 0, 1, v => Math.round(v * 100) + '%'),
    h('div', { class: 'mute', style: 'font-size:10.5px;line-height:1.6' }, '上のトラック（V2・V3）の映像が手前に重なります。小さくした映像はプレビュー上でドラッグして動かせます。'));
}
// 調整：選んだクリップの配置・フェード・色・音量をまとめて表示する
function adjustPanel() {
  const vis = targets(['video', 'image']), aud = targets(['audio']), any = vis.length + aud.length > 0; const a = audioPanel();
  return [head('調整'), h('div', { class: 'pscroll' },
    !any && hint('タイムラインでクリップを選ぶと、配置・フェード・色・音量をここで調整できます。'),
    vis.length > 0 && placeSec(vis), any && fxPanel()[1], vis.length > 0 && colorPanel()[1], aud.length > 0 && a[1], a[2])];
}
// 文字：テロップの追加と字幕の一覧
function wordsPanel() { const t = textPanel(), c = capPanel(); return [head('文字', null, clipsOn('T1').length), t[1], c[1], c[2]]; }

export const LEFT = { media: [mediaPanel, 252], fx: [adjustPanel, 280], color: [adjustPanel, 280], audio: [adjustPanel, 280], text: [wordsPanel, 300], cap: [wordsPanel, 300], check: [checkPanel, 272], ws: [wsPanel, 252] };
