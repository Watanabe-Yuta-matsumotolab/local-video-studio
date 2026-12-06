// ゆっくり実況：キャラクター、台本からの音声・字幕の一括生成、立ち絵と口パク
import { h, btn, S, P, api, uid, media, clip, track, end, audible, commit, refresh, emit, on, toast, job, frame, clamp, placeMedia, addText, addMarker, TEXT_STYLES } from './core.js';
import { parseScript, openScriptFile, saveScriptFile, exportYmm4Csv, applyCuts, loadProfiles, personaLine, jikkyouFromVideo, selectedVideo } from './yukkuri-io.js';
import { importPaths } from './panels.js';
import { stage } from './viewer.js';

// ---------- キャラクター ----------
const PALETTE = ['#c8322d', '#a87a00', '#2f7fc1', '#3c9a5f', '#8a55c7', '#c2569b'];
const newChar = (name, i) => ({ id: uid('ch'), name, textColor: '#ffffff', outline: PALETTE[i % PALETTE.length], voice: '', speed: 1.1, pitch: [10, -20, 25, -35][i % 4], side: i % 2 ? 'left' : 'right', size: 0.3, flip: false, img: { closed: null, open: null, blink: null }, show: true });
export function chars() { if (!P().chars) P().chars = [newChar('霊夢', 0), newChar('魔理沙', 1)]; autoAssign(P().chars); return P().chars; }
// 立ち絵が未設定のキャラクターに、名前の合う素材フォルダーを一度だけ探して割り当てる
function autoAssign(list) {
  for (const ch of list) if (ch.folder === undefined) { ch.folder = null; if (!ch.img?.closed) api.findCharFolder(ch.name).then(f => { if (f && !ch.folder && !ch.img?.closed) { ch.folder = f; touch(); } }).catch(() => {}); }
}
export const charById = id => chars().find(c => c.id === id);
const touch = () => { S.saved = false; emit('dirty'); refresh('left'); emit('seek'); };
export const subStyle = ch => ({ ...TEXT_STYLES.sub, size: 54, bold: true, box: false, y: 0.88, color: ch.textColor, outline: ch.outline });
function restyle(ch) { let n = 0; for (const c of P().clips) if (c.kind === 'text' && c.charId === ch.id) { c.style.color = ch.textColor; c.style.outline = ch.outline; n++; } return n; }

// ---------- 音声エンジン ----------
let ttsLoading = null;
export function loadTts(force = false) {
  if (S.tts && !force) return Promise.resolve(S.tts);
  return ttsLoading ||= api.ttsStatus().then(st => { S.tts = st; return st; }).catch(() => (S.tts = { voicevox: { ok: false, speakers: [] }, sapi: [] })).finally(() => { ttsLoading = null; refresh('left'); });
}
// キャラクターに使う音声を決める。指定のエンジンが使えないときは使えるものに切り替える。
function resolveVoice(ch, idx) {
  const st = S.tts; if (!st) return null; const vv = st.voicevox; const ja = st.sapi.find(v => /^ja/i.test(v.lang)) || st.sapi[0];
  const v = ch.voice || '';
  if (v.startsWith('vv:') && vv.ok) return { engine: 'voicevox', voice: Number(v.slice(3)) };
  if (v.startsWith('sapi:') && st.sapi.some(x => x.name === v.slice(5))) return { engine: 'sapi', voice: v.slice(5) };
  if (vv.ok && vv.speakers.length) { const sp = vv.speakers[idx % vv.speakers.length]; if (sp.styles[0]) return { engine: 'voicevox', voice: sp.styles[0].id }; }
  return ja ? { engine: 'sapi', voice: ja.name } : null;
}
function voiceLabel(ch, idx) {
  const r = resolveVoice(ch, idx); if (!r) return '音声なし';
  if (r.engine === 'sapi') return r.voice.replace(/^Microsoft | Desktop$/g, '') + '（Windows）';
  for (const sp of S.tts.voicevox.speakers) for (const s of sp.styles) if (s.id === r.voice) return `${sp.name}・${s.name}`;
  return 'VOICEVOX';
}

// ---------- 台本 ----------
// 字幕用の改行（1行24文字を目安に、句読点の後ろで折る）
export function wrapSub(text, max = 26) {
  const cs = [...String(text)]; const out = []; let i = 0;
  while (cs.length - i > max) { let cut = i + max; for (let k = i + max; k > i + max / 2; k--) if ('、。！？!?,. 　'.includes(cs[k - 1])) { cut = k; break; } out.push(cs.slice(i, cut).join('').trim()); i = cut; }
  out.push(cs.slice(i).join('').trim());
  return out.filter(Boolean).join('\n');
}
function ensureVoiceTrack() {
  let t = track('VO');
  if (!t) { t = { id: 'VO', kind: 'audio', label: 'ボイス', locked: false, hidden: false, muted: false, solo: false, denoise: false }; const i = P().tracks.findIndex(x => x.id === 'A1'); P().tracks.splice(i >= 0 ? i + 1 : P().tracks.map(x => x.kind).lastIndexOf('audio') + 1, 0, t); }
  return t;
}
// 音声ファイルと字幕を、再生位置から順に並べる。rows: [{ ch, text, path }]
async function placeLines(rows, label) {
  await importPaths([...new Set(rows.map(r => r.path))]);
  let t = frame(S.t); const t0 = t; const gap = P().lineGap ?? 0.25; let n = 0; const made = [];
  for (const r of rows) {
    const m = P().media.find(x => x.path === r.path); if (!m || !m.duration) continue;
    if (r.at != null) t = Math.max(t, frame(r.at));
    if (r.scene) addMarker(t, r.scene);
    m.voice = true; m.rights = 'ok'; m.dup = false; m.name = `${r.ch.name}：${[...r.text].slice(0, 18).join('')}`; m.folder = 'ボイス';
    const c = clip(placeMedia(m, t, { aTrack: 'VO' })[0]); if (!c) continue;
    c.charId = r.ch.id; made.push(c);
    if (r.dir) { c.scriptDir = true; if (r.dir.emotion) c.emotion = r.dir.emotion; if (r.dir.fx) c.fx = r.dir.fx; if (r.dir.se) await setSe(c, r.dir.se); }
    const sub = addText('T1', t, m.duration + gap, wrapSub(r.text), 'sub'); sub.style = subStyle(r.ch); sub.charId = r.ch.id;
    t = frame(t + m.duration + gap); n++;
  }
  if (!n) { toast('配置できる音声がありませんでした', 'err'); return []; }
  S.sel = new Set(); S.selText = null; commit(label.replace('N', n)); S.t = t0; emit('seek');
  toast(`${n}行を配置しました（${(t - t0).toFixed(1)}秒）`);
  return made;
}
export async function generateFromScript() {
  if (S.ui.ttsBusy) return;
  // 台本の一部を選択しているときは、その部分だけを生成する
  const ta = document.querySelector('#left textarea[aria-label="台本"]'); const part = ta && ta.selectionEnd > ta.selectionStart ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : null;
  const parsed = parseScript(part || P().script); if (!parsed.lines.length) return toast('台本が空です');
  if (parsed.warn.length) toast(`台本に要確認の箇所が ${parsed.warn.length}件あります（${parsed.warn[0]}）`, 'err');
  if (ensureVoiceTrack().locked || track('T1')?.locked) return toast('ボイス（VO）または字幕（T1）のトラックがロックされています');
  await loadTts(true);
  for (const name of parsed.newNames) chars().push(newChar(name, chars().length));
  const cs = chars(); const rows = parsed.lines.map(l => ({ ch: cs.find(c => c.name === l.name) || cs[0], text: l.text, at: l.at, dir: l.dir, scene: l.scene }));
  const items = rows.map(r => { const v = resolveVoice(r.ch, cs.indexOf(r.ch)); return v && { ...v, text: r.text, speed: r.ch.speed, pitch: r.ch.pitch }; });
  if (items.some(x => !x)) return toast('使える音声が見つかりません。VOICEVOX を起動するか、Windows の日本語音声を追加してください。', 'err');
  S.ui.ttsBusy = { done: 0, total: items.length }; refresh('left');
  let paths;
  try { paths = await job('音声を合成', () => api.tts(items)); } catch (e) { toast('音声の合成に失敗しました：' + e.message, 'err'); return; } finally { S.ui.ttsBusy = null; refresh('left'); }
  const fail = paths.filter(p => !p).length; if (fail) toast(`${fail}行の音声を作れませんでした`, 'err');
  const made = await placeLines(rows.map((r, i) => ({ ...r, path: paths[i] })).filter(r => r.path), '台本から音声と字幕を生成（N行）');
  // 続けてAIに演出を任せる（オフにできる）
  const rest = made.filter(c => !c.scriptDir);
  if (rest.length && P().autoDirect !== false && S.sys?.llm?.models?.length) await directWithAi(undefined, rest);
}
api.on('tts-progress', p => { if (S.ui.ttsBusy) { S.ui.ttsBusy = p; const el = document.querySelector('#left .ttsp'); if (el) el.textContent = `音声を合成中… ${p.done} / ${p.total}`; } });
// 別のソフトで作った音声ファイルを読み込む。同じ名前の .txt があればセリフとして使う。
export async function importVoiceFiles() {
  const files = (await api.pickAudio() || []).sort((a, b) => a.localeCompare(b, 'ja', { numeric: true })); if (!files.length) return;
  if (ensureVoiceTrack().locked || track('T1')?.locked) return toast('ボイス（VO）または字幕（T1）のトラックがロックされています');
  const cs = chars(); const rows = []; let cur = cs[0];
  for (const f of files) {
    const base = f.split(/[\\/]/).pop().replace(/\.[^.]+$/, ''); let text = null; try { text = await api.sidecarText(f); } catch {}
    const m = text && text.match(/^([^：:「\s]{1,10})\s*[：:]\s*([\s\S]+)$/);
    const named = m && cs.find(c => c.name === m[1]) || cs.find(c => base.includes(c.name));
    if (named) cur = named;
    rows.push({ ch: cur, text: (m && cs.some(c => c.name === m[1]) ? m[2] : text || base).replace(/\s*\r?\n\s*/g, ''), path: f });
  }
  await placeLines(rows, '音声ファイルから字幕を配置（N行）');
}

// ---------- 演出の種類 ----------
// 表情：[表示名, 目の番号, 口の番号, 顔色の番号]（動く立ち絵の素材フォルダーを使うキャラクターで有効）
export const EMOTIONS = { normal: ['ふつう', 0, 0, 0], joy: ['喜び', 19, 4, 0], anger: ['怒り', 2, 6, 6], sad: ['悲しみ', 16, 2, 2], surprise: ['驚き', 15, 3, 0], smug: ['ドヤ顔', 5, 5, 0], shy: ['照れ', 24, 2, 5], panic: ['焦り', 18, 6, 2], jito: ['呆れ', 1, 1, 0] };
export const FX = { none: 'なし', jump: 'ジャンプ', shake: 'ぶるぶる震える', spin: 'くるくる回転', nod: 'うなずく', turn: '振り向く（反転）', zoom: 'ずいっと寄る' };
// 動き：セリフの開始からの秒数 tt と長さ dur から、位置・回転・拡大・反転を返す（dx, dy は立ち絵の高さに対する割合）
function fxPose(fx, tt, dur) {
  const p = { dx: 0, dy: 0, rot: 0, sc: 1, flip: false };
  if (fx === 'jump' && tt < 0.5) p.dy = -0.14 * Math.abs(Math.sin(tt / 0.25 * Math.PI));
  else if (fx === 'shake' && tt < 0.6) p.dx = 0.025 * Math.sin(tt * 70);
  else if (fx === 'spin' && tt < 0.7) { const x = tt / 0.7; p.rot = 720 * (1 - (1 - x) * (1 - x)); }
  else if (fx === 'nod' && tt < 0.5) p.dy = 0.05 * Math.abs(Math.sin(tt / 0.25 * Math.PI));
  else if (fx === 'turn') p.flip = true;
  else if (fx === 'zoom') p.sc = 1 + 0.18 * clamp(Math.min(tt / 0.15, (dur - tt) / 0.15), 0, 1);
  return p;
}

// ---------- 口パク・まばたき・ポーズ ----------
const STATES = ['closed', 'half', 'open', 'blink'];
const seed = id => [...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 99991, 7);
export const voiceClips = () => P().clips.filter(c => c.charId && c.kind === 'audio').sort((a, b) => a.start - b.start);
const speakingClip = (ch, t) => P().clips.find(c => c.charId === ch.id && c.kind === 'audio' && t >= c.start && t < end(c) && audible(track(c.track)));
export function charState(ch, t, c = speakingClip(ch, t)) {
  if (c) {
    const q = Math.floor(t * 15) / 15, w = media(c.mediaId)?.wave;
    if (!w) return Math.floor(t * 8) % 2 ? 'open' : 'closed';
    const i0 = Math.max(0, Math.floor((c.in + q - c.start) * w.rate)), n = Math.ceil(w.rate / 15); let mx = 0;
    for (let k = i0; k < i0 + n; k++) mx = Math.max(mx, w.peaks[k] || 0);
    return mx > 95 ? 'open' : mx > 55 ? 'half' : 'closed';
  }
  return (t + seed(ch.id) % 300 / 100) % 4.2 < 0.13 ? 'blink' : 'closed';
}
// ある時刻の立ち絵の状態。表情は、そのキャラクターのセリフ中と直後0.6秒まで続く。
export function poseAt(ch, t) {
  const c = speakingClip(ch, t); let emo = 'normal';
  if (ch.folder) { const src = c || P().clips.find(x => x.charId === ch.id && x.kind === 'audio' && t >= end(x) && t < end(x) + 0.6); if (src?.emotion && EMOTIONS[src.emotion]) emo = src.emotion; }
  const f = c ? fxPose(c.fx, t - c.start, c.dur) : { dx: 0, dy: 0, rot: 0, sc: 1, flip: false };
  return { emo, state: charState(ch, t, c), flip: !!ch.flip !== f.flip, dx: Math.round(f.dx * 200) / 200, dy: Math.round(f.dy * 200) / 200, rot: Math.round(f.rot / 6) * 6 % 360, sc: Math.round(f.sc * 100) / 100, moving: !!c && c.fx && c.fx !== 'none' };
}
export const visibleChars = () => (P().noTachie ? [] : chars().filter(ch => ch.show !== false && P().clips.some(c => c.charId === ch.id && c.kind === 'audio')));
// 同じ側に複数いるときは内側へずらして並べる
const xOf = ch => { const k = visibleChars().filter(c => (c.side === 'left') === (ch.side === 'left')).indexOf(ch); const x = 0.11 + Math.max(0, k) * (ch.size || 0.3) * 0.52; return ch.side === 'left' ? x : 1 - x; };

// ---------- 立ち絵（表情ごとに、口と目の4状態を同じ大きさの画像にそろえる） ----------
const spriteCache = new Map(), imgCache = new Map();
const keyOf = ch => [ch.id, ch.outline, ch.folder, ch.img?.closed, ch.img?.open, ch.img?.blink].join('|');
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('画像を読み込めません')); i.src = src; });
const fileImg = f => { if (!imgCache.has(f)) imgCache.set(f, api.imageData(f).then(loadImg)); return imgCache.get(f); };
function placeholder(ch, state) {
  const c = document.createElement('canvas'); c.width = 360; c.height = 360; const g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.beginPath(); g.ellipse(180, 345, 110, 12, 0, 0, 7); g.fill();
  g.fillStyle = ch.outline; g.beginPath(); g.arc(180, 185, 155, 0, 7); g.fill();
  g.fillStyle = '#fff3e4'; g.beginPath(); g.ellipse(180, 215, 122, 104, 0, 0, 7); g.fill();
  g.fillStyle = 'rgba(240,120,120,0.35)'; for (const x of [105, 255]) { g.beginPath(); g.ellipse(x, 250, 20, 11, 0, 0, 7); g.fill(); }
  g.strokeStyle = '#2b2b33'; g.fillStyle = '#2b2b33'; g.lineWidth = 7; g.lineCap = 'round';
  for (const x of [132, 228]) {
    if (state === 'blink') { g.beginPath(); g.moveTo(x - 16, 205); g.quadraticCurveTo(x, 216, x + 16, 205); g.stroke(); }
    else { g.beginPath(); g.ellipse(x, 202, 13, 21, 0, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(x - 4, 194, 5, 0, 7); g.fill(); g.fillStyle = '#2b2b33'; }
  }
  if (state === 'half') { g.fillStyle = '#8f2f35'; g.beginPath(); g.ellipse(180, 266, 17, 10, 0, 0, 7); g.fill(); }
  else if (state === 'open') { g.fillStyle = '#8f2f35'; g.beginPath(); g.ellipse(180, 266, 25, 21, 0, 0, 7); g.fill(); }
  else { g.beginPath(); g.moveTo(160, 262); g.quadraticCurveTo(180, 276, 200, 262); g.stroke(); }
  return c;
}
// 動く立ち絵の素材フォルダーから重ね合わせる。
// 番号だけのファイル（口_00.png）が開いた状態、.0 が閉じた状態、.1〜 がその途中。
const partsCache = new Map();
async function composeFolder(ch, emo) {
  if (!partsCache.has(ch.folder)) partsCache.set(ch.folder, api.charParts(ch.folder));
  const p = await partsCache.get(ch.folder); const [, eyeN, mouthN, faceN] = EMOTIONS[emo] || EMOTIONS.normal;
  const byNum = (list, n) => list.find(f => new RegExp('_0*' + n + '\\.png$', 'i').test(f)) || list.find(f => /_\d+\.png$/i.test(f)) || list[0];
  const step = (list, b, k) => b && list.find(f => f === b.replace(/\.png$/i, '.' + k + '.png'));
  const mo = byNum(p['口'], mouthN), eo = byNum(p['目'], eyeN);
  const mouth = { open: mo, half: step(p['口'], mo, 2) || mo, closed: step(p['口'], mo, 0) || mo }; mouth.blink = mouth.closed;
  const eye = { open: eo, half: eo, closed: eo, blink: step(p['目'], eo, 0) || eo };
  const under = [p['体'][0], byNum(p['顔色'], faceN), p['髪'][0]], over = [p['眉'][0], p['他'].find(f => /服_[^\\/]*$/.test(f))];
  const first = await fileImg(under.find(Boolean) || mo || eo);
  const H = Math.min(720, first.naturalHeight), W = Math.max(2, Math.round(H * first.naturalWidth / first.naturalHeight)); const cv = {};
  for (const st of STATES) { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); for (const f of [...under, mouth[st], eye[st], ...over]) if (f) g.drawImage(await fileImg(f), 0, 0, W, H); cv[st] = c; }
  return cv;
}
async function buildSprites(ch, emo) {
  const im = ch.img || {}; let cv = null;
  if (ch.folder) { try { cv = await composeFolder(ch, emo); } catch (e) { cv = null; partsCache.delete(ch.folder); toast(`${ch.name} の立ち絵を読み込めません：${e.message}`, 'err'); } }
  else if (im.closed) {
    try {
      const src = {}; for (const st of STATES) src[st] = await fileImg(im[st] || (st === 'half' && im.open) || im.closed);
      const H = Math.min(720, src.closed.naturalHeight), W = Math.max(2, Math.round(H * src.closed.naturalWidth / src.closed.naturalHeight));
      cv = {}; for (const st of STATES) { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(src[st], 0, 0, W, H); cv[st] = c; }
    } catch (e) { cv = null; toast(`${ch.name} の立ち絵を読み込めません。仮の絵で表示します。`, 'err'); }
  }
  if (!cv) { cv = {}; for (const st of STATES) cv[st] = placeholder(ch, st); }
  const out = { w: cv.closed.width, h: cv.closed.height, cv }; for (const st of STATES) out[st] = cv[st].toDataURL('image/png');
  return out;
}
function sprites(ch, emo = 'normal') { const k = keyOf(ch) + '|' + (ch.folder ? emo : 'normal'); if (!spriteCache.has(k)) spriteCache.set(k, buildSprites(ch, emo)); return spriteCache.get(k); }

// プレビュー
const charLayer = h('div', { class: 'layer', style: { pointerEvents: 'none', zIndex: 15 } });
stage.insertBefore(charLayer, stage.children[1]);
const els = new Map();
function renderChars() {
  const list = visibleChars();
  for (const [id, e] of els) { const ch = list.find(c => c.id === id); if (!ch || e.key !== keyOf(ch)) { e.wrap.remove(); els.delete(id); } }
  for (const ch of list) {
    let e = els.get(ch.id);
    if (!e) { e = { key: keyOf(ch), wrap: h('div', { class: 'charwrap' }), sets: new Map(), shown: null, ar: 1 }; els.set(ch.id, e); charLayer.append(e.wrap); }
    const p = poseAt(ch, S.t); const emo = ch.folder ? p.emo : 'normal';
    if (!e.sets.has(emo)) {
      e.sets.set(emo, null); const cur = e;
      sprites(ch, emo).then(sp => { if (els.get(ch.id) !== cur) return; const imgs = {}; cur.ar = sp.w / sp.h; cur.wrap.style.aspectRatio = `${sp.w} / ${sp.h}`; for (const st of STATES) { imgs[st] = h('img', { src: sp[st], draggable: false, style: { visibility: 'hidden' } }); cur.wrap.append(imgs[st]); } cur.sets.set(emo, imgs); renderChars(); });
    }
    e.wrap.style.left = xOf(ch) * 100 + '%'; e.wrap.style.height = (ch.size || 0.3) * 100 + '%';
    e.wrap.style.transform = `translate(calc(-50% + ${p.dx / e.ar * 100}%), ${p.dy * 100}%) rotate(${p.rot}deg) scale(${p.flip ? -p.sc : p.sc}, ${p.sc})`;
    const img = e.sets.get(emo)?.[p.state];
    if (img && img !== e.shown) { if (e.shown) e.shown.style.visibility = 'hidden'; img.style.visibility = 'visible'; e.shown = img; }
  }
}
on('sync', renderChars);

// 書き出し用：ポーズごとの PNG と、時間順の切り替え表。回転やジャンプがはみ出さないよう、立ち絵より大きい枠に描く。
const savedPng = new Map();
export async function exportSprites(from, to, W, H) {
  const out = []; const even = n => Math.max(2, Math.round(n / 2) * 2);
  for (const ch of visibleChars()) {
    const base = await sprites(ch, 'normal'); const hp = even((ch.size || 0.3) * H), wp = even(hp * base.w / base.h), B = even(Math.max(wp, hp) * 1.5); const frames = [];
    const cv = document.createElement('canvas'); cv.width = B; cv.height = B; const g = cv.getContext('2d');
    for (let t = from; t < to - 1e-6;) {
      const p = poseAt(ch, t + 1e-4); const step = p.moving ? 1 / 30 : 1 / 15, d = Math.min(step, to - t);
      const key = [seed(keyOf(ch)), p.emo, p.state, p.flip ? 1 : 0, p.dx, p.dy, p.rot, p.sc, B, hp].join('_');
      if (!savedPng.has(key)) {
        const sp = await sprites(ch, p.emo);
        g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, B, B); g.translate(B / 2 + p.dx * hp, B / 2 + p.dy * hp); g.rotate(p.rot * Math.PI / 180); g.scale(p.flip ? -p.sc : p.sc, p.sc);
        g.drawImage(sp.cv[p.state], -wp / 2, -hp / 2, wp, hp);
        savedPng.set(key, await api.savePng('p' + seed(key) + '_' + key.replace(/[^\w]/g, 'm'), cv.toDataURL('image/png')));
      }
      const path = savedPng.get(key), last = frames[frames.length - 1];
      if (last && last.path === path) last.dur += d; else frames.push({ path, dur: d });
      t += d;
    }
    if (frames.length) out.push({ frames, x: Math.round(xOf(ch) * W - B / 2), y: Math.round(H - hp / 2 - B / 2), w: B, h: B });
  }
  return out;
}

// ---------- セリフごとの演出（表情・動き・効果音） ----------
const voiceOf = c => (!c || !c.charId ? null : c.kind === 'audio' ? c : P().clips.find(x => x.kind === 'audio' && x.charId === c.charId && Math.abs(x.start - c.start) < 0.02) || null);
const subOf = v => P().clips.find(x => x.kind === 'text' && x.charId === v.charId && Math.abs(x.start - v.start) < 0.02);
export const lineText = v => String(subOf(v)?.text || media(v.mediaId)?.name || '').replace(/\n/g, '');
function selectedLines() { const out = []; for (const id of [...S.sel, S.selText]) { const v = voiceOf(clip(id)); if (v && !out.includes(v)) out.push(v); } return out.sort((a, b) => a.start - b.start); }
let seLib = null;
export const loadSe = () => (seLib ||= api.seList().catch(() => []));
// 効果音は A3 トラックの、セリフの開始位置に置く。name が空なら外す。
async function setSe(v, name) {
  const lib = await loadSe(); const s = name && lib.find(x => x.name === name);
  P().clips = P().clips.filter(c => c.seFor !== v.id); v.se = null; if (!s) return false;
  const tr = track('A3'); if (!tr || tr.locked) return false;
  await importPaths([s.path]); const m = P().media.find(x => x.path === s.path); if (!m) return false;
  m.rights = 'ok'; m.dup = false; m.folder = '効果音'; m.name = s.name;
  const c = clip(placeMedia(m, v.start, { aTrack: 'A3' })[0]); if (!c) return false;
  c.seFor = v.id; c.gain = -8; v.se = s.name; return true;
}
// 手で直した内容を「好み」として覚えておき、次回からAIへの指示に含める
const EX_KEY = 'lvs.directionExamples';
const examples = () => { try { return JSON.parse(localStorage.getItem(EX_KEY) || '[]'); } catch { return []; } };
function remember(v) { const text = lineText(v); if (!text) return; const list = examples().filter(x => x.text !== text); list.unshift({ text, name: charById(v.charId)?.name || '', emotion: v.emotion || 'normal', fx: v.fx || 'none', se: v.se || 'none' }); try { localStorage.setItem(EX_KEY, JSON.stringify(list.slice(0, 30))); } catch {} }
async function editLines(lines, key, value) {
  for (const v of lines) { if (key === 'se') await setSe(v, value === 'none' ? null : value); else v[key] = value; v.aiDir = false; remember(v); }
  commit(`セリフの${{ emotion: '表情', fx: '動き', se: '効果音' }[key]}を変更`); emit('seek');
}
export async function directWithAi(hint = P().dirHint || '', only = null) {
  if (S.ui.dirBusy) return;
  const model = S.sys?.llm?.models?.[0]?.name; if (!model) return toast('ローカルLLM（Ollama）が見つかりません。起動してからもう一度試してください。', 'err');
  const sel = selectedLines(); const all = voiceClips(); const lines = only || (sel.length > 1 ? sel : all.filter(v => !v.scriptDir)); if (!lines.length) return toast(all.length ? '台本で演出を指定済みの行だけです。直したい行を選んでから押してください。' : '先に台本から音声と字幕を生成してください');
  await loadProfiles(); const names = [...new Set(lines.map(v => charById(v.charId)?.name).filter(Boolean))];
  const se = await loadSe(); const tachie = !P().noTachie; const ex = examples();
  const system = ['あなたはゆっくり実況動画の演出家です。台本の各行に、表情・動き・効果音を1つずつ選びます。',
    'JSONだけを返します：{"lines":[{"i":行番号,"emotion":"...","fx":"...","se":"..."}]}',
    'キャラクター：\n' + names.map(personaLine).join('\n'),
    'emotion（表情）：' + Object.entries(EMOTIONS).map(([k, v]) => `${k}=${v[0]}`).join(' / '),
    tachie ? 'fx（立ち絵の動き）：none=なし / jump=喜び・強調で跳ねる / shake=怒り・恐怖・寒さで震える / spin=大喜びやおふざけで回転する / nod=同意してうなずく / turn=相手の方へ振り向く・ツッコミ / zoom=強く主張して詰め寄る' : 'fx は必ず none にしてください（この動画は立ち絵を使いません）。',
    'se（効果音）：none=なし / ' + se.map(s => s.name).join(' / '),
    'ルール：動きを付けるのは全体の3割まで、効果音は2割まで。淡々とした行は fx も se も none。同じ動きや効果音を続けて使わない。spin は特に目立つ行だけ。行番号は入力と同じ番号を使い、すべての行を返す。',
    hint && `演出の方針：${hint}`,
    ex.length && 'この利用者が過去に手で直した例（好みとして優先する）：\n' + ex.slice(0, 12).map(x => `「${x.text}」→ emotion=${x.emotion}, fx=${x.fx}, se=${x.se}`).join('\n')].filter(Boolean).join('\n');
  S.ui.dirBusy = { done: 0, total: lines.length }; refresh('left'); const res = [];
  try {
    for (let i = 0; i < lines.length; i += 25) {
      const prompt = lines.slice(i, i + 25).map((v, k) => `${i + k + 1} ${charById(v.charId)?.name || ''}：${lineText(v)}`).join('\n');
      const r = await job('AIが演出を考え中', () => api.llm({ model, system, prompt }));
      for (const x of r?.lines || []) if (Number(x.i) >= 1) res[Number(x.i) - 1] = x;
      S.ui.dirBusy = { done: Math.min(lines.length, i + 25), total: lines.length }; refresh('left');
    }
  } catch (e) { S.ui.dirBusy = null; refresh('left'); return toast('AIの処理に失敗しました：' + e.message, 'err'); }
  let ne = 0, nf = 0, ns = 0, spins = 0; const maxSpin = Math.max(1, Math.ceil(lines.length / 12));
  for (const [i, v] of lines.entries()) {
    const x = res[i]; if (!x || !clip(v.id)) continue;
    v.emotion = EMOTIONS[x.emotion] ? x.emotion : 'normal'; v.fx = tachie && FX[x.fx] ? x.fx : 'none'; v.aiDir = true; v.scriptDir = false;
    if (v.fx === 'spin' && ++spins > maxSpin) v.fx = 'jump';
    if (v.emotion !== 'normal') ne++; if (v.fx !== 'none') nf++; if (await setSe(v, se.some(s => s.name === x.se) ? x.se : null)) ns++;
  }
  // 動きが多すぎるときは、目立たないもの（うなずき・振り向き）から外して全体の4割までに抑える
  const moved = lines.filter(v => v.aiDir && v.fx && v.fx !== 'none').sort((a, b) => ['nod', 'turn', 'shake', 'zoom', 'jump', 'spin'].indexOf(a.fx) - ['nod', 'turn', 'shake', 'zoom', 'jump', 'spin'].indexOf(b.fx));
  while (moved.length > Math.max(1, Math.ceil(lines.length * 0.4))) { moved.shift().fx = 'none'; nf--; }
  S.ui.dirBusy = null; commit(`AI：演出を付けました（表情${ne}・動き${nf}・効果音${ns}）`, 'ai'); emit('seek');
  toast(`${lines.length}行に演出を付けました（表情${ne}・動き${nf}・効果音${ns}）`, 'ai');
}

// ---------- 台本パネル ----------
const slider = (label, value, min, max, step, fmt, onChange) => { const out = h('span', { class: 'mono dim', style: 'text-align:right;font-size:10.5px' }, fmt(value)); return h('label', { class: 'sl' }, h('span', { class: 'dim' }, label), h('input', { type: 'range', min, max, step, value, onInput: e => { out.textContent = fmt(Number(e.target.value)); }, onChange: e => onChange(Number(e.target.value)) }), out); };
const line = (l, c) => h('label', { class: 'sl', style: 'grid-template-columns:64px 1fr' }, h('span', { class: 'dim' }, l), c);
const check = (label, checked, onChange, title) => h('label', { class: 'row', style: 'font-size:11.5px;cursor:pointer;gap:6px', title }, h('input', { type: 'checkbox', checked, onChange: e => onChange(e.target.checked) }), label);
let audition = null;
const playFile = f => { audition?.pause(); audition = new Audio(api.fileUrl(f)); audition.play().catch(() => {}); };
async function listen(ch) {
  await loadTts(); const v = resolveVoice(ch, chars().indexOf(ch)); if (!v) return toast('使える音声が見つかりません', 'err');
  try { const [f] = await job('試聴用の音声を合成', () => api.tts([{ ...v, text: `${ch.name}だよ。ゆっくりしていってね。`, speed: ch.speed, pitch: ch.pitch }])); if (!f) throw new Error('合成に失敗しました'); playFile(f); }
  catch (e) { toast('試聴できません：' + e.message, 'err'); }
}
function profileNote(ch) {
  const p = S.profiles?.[ch.name];
  return h('div', { class: 'col', style: 'gap:2px;font-size:10.5px;line-height:1.6' },
    h('span', { class: p ? 'dim' : 'mute' }, p ? `性格：${p.summary || '—'}` : '性格・口調は未設定です。設定ファイルに書くと、AIの演出と実況セリフに反映されます。'),
    p && h('span', { class: 'mute' }, `一人称「${p.firstPerson || '私'}」・語尾 ${(p.endings || []).join(' ')}`),
    h('button', { class: 'blue', style: 'align-self:flex-start;font-size:10.5px', onClick: () => api.openPath('profiles') }, 'キャラクター設定ファイルを開く'));
}
function vidCtl(model) {
  if (S.ui.vidBusy) return h('div', { class: 'row put vidp', style: 'font-size:11.5px;height:28px' }, S.ui.vidBusy);
  const v = selectedVideo(); if (!v || !model) return null;
  return btn(`選んだ映像から実況セリフを作る（${Math.round(v.dur)}秒）`, () => jikkyouFromVideo(v), { style: 'justify-content:center;color:var(--put);border-color:oklch(0.74 0.13 300 / 0.45)', title: '映像のフレームをAIが見て、出来事に合わせた掛け合いを台本に追記します' });
}
// 設定ファイルを外で直して戻ってきたら読み直す
window.addEventListener('focus', () => { if (S.profiles) loadProfiles(true); });
function charEditor(ch, idx) {
  const st = S.tts; const used = P().clips.some(c => c.charId === ch.id);
  const set = (k, v) => { ch[k] = v; touch(); };
  const color = (k, label) => h('label', { class: 'row', style: 'gap:6px;font-size:11.5px' }, h('input', { type: 'color', value: ch[k], 'aria-label': label, onChange: e => { ch[k] = e.target.value; const n = restyle(ch); if (n) commit(`${ch.name} の字幕の色を変更`); touch(); } }), h('span', { class: 'dim' }, label));
  const pick = (k, label) => h('button', { class: 'chip' + (ch.img[k] ? ' on' : ''), title: ch.img[k] || '未設定', onClick: async () => { const f = await api.pickOpen({ title: `${ch.name}：${label}の画像`, filters: [{ name: '画像', extensions: ['png', 'webp', 'gif', 'jpg', 'jpeg'] }] }); if (f) { ch.img[k] = f; touch(); } } }, label);
  return h('div', { class: 'col', style: 'gap:8px;padding:8px 10px 10px;background:var(--bg1);border-radius:6px' },
    line('名前', h('input', { class: 'field', value: ch.name, 'aria-label': 'キャラクターの名前', onKeydown: e => e.stopPropagation(), onChange: e => { const v = e.target.value.trim(); if (v && !chars().some(c => c !== ch && c.name === v)) set('name', v); else refresh('left'); } })),
    profileNote(ch),
    line('声', h('select', { class: 'field', 'aria-label': '声', onChange: e => set('voice', e.target.value) },
      h('option', { value: '', selected: !ch.voice }, `自動（${st ? voiceLabel({ ...ch, voice: '' }, idx) : '確認中'}）`),
      st?.voicevox.ok && h('optgroup', { label: 'VOICEVOX' }, st.voicevox.speakers.flatMap(sp => sp.styles.map(s => h('option', { value: 'vv:' + s.id, selected: ch.voice === 'vv:' + s.id }, `${sp.name}・${s.name}`)))),
      st?.sapi.length > 0 && h('optgroup', { label: 'Windows 標準' }, st.sapi.map(v => h('option', { value: 'sapi:' + v.name, selected: ch.voice === 'sapi:' + v.name }, v.name.replace(/^Microsoft | Desktop$/g, '') + `（${v.lang}）`))))),
    slider('速さ', ch.speed, 0.6, 1.8, 0.05, v => v.toFixed(2) + '倍', v => set('speed', v)),
    slider('高さ', ch.pitch, -50, 50, 5, v => (v > 0 ? '+' : '') + v, v => set('pitch', v)),
    h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, color('textColor', '文字色'), color('outline', '縁取り'), btn('試聴', () => listen(ch), { class: 'sm', style: 'margin-left:auto' })),
    h('div', { class: 'plabel', style: 'padding-top:2px' }, h('span', {}, '立ち絵'), (ch.img.closed || ch.folder) && h('button', { class: 'blue', onClick: () => { ch.img = { closed: null, open: null, blink: null }; ch.folder = null; touch(); } }, '外す')),
    h('button', { class: 'chip' + (ch.folder ? ' on' : ''), style: 'align-self:flex-start;max-width:100%', title: ch.folder || '体・口・目 などのパーツが入ったフォルダー（ゆっくりMovieMaker4 の「動く立ち絵」形式）', onClick: async () => { try { const d = await api.pickCharFolder(); if (d) { ch.folder = d; ch.img = { closed: null, open: null, blink: null }; touch(); } } catch (e) { toast(e.message, 'err'); } } }, ch.folder ? '素材フォルダー：' + ch.folder.split(/[\\/]/).pop() : '素材フォルダーを選ぶ…'),
    !ch.folder && h('div', { class: 'mute', style: 'font-size:10.5px' }, 'または、画像を1枚ずつ指定（透過PNGを推奨）'),
    !ch.folder && h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, pick('closed', '口閉じ'), pick('open', '口開け'), pick('blink', 'まばたき')),
    !ch.img.closed && !ch.folder && h('div', { class: 'mute', style: 'font-size:10.5px;line-height:1.6' }, '画像を指定するまでは、仮の絵で表示します。表情の切り替えは素材フォルダーを使うときだけ働きます。'),
    line('位置', h('select', { class: 'field', 'aria-label': '位置', onChange: e => set('side', e.target.value) }, [['left', '画面の左下'], ['right', '画面の右下']].map(([v, l]) => h('option', { value: v, selected: ch.side === v }, l)))),
    slider('大きさ', ch.size, 0.15, 0.7, 0.01, v => Math.round(v * 100) + '%', v => set('size', v)),
    h('div', { class: 'row', style: 'gap:12px;flex-wrap:wrap' },
      check('左右反転', !!ch.flip, v => set('flip', v), '立ち絵を左右反転して、画面の内側を向かせます'),
      check('立ち絵を表示', ch.show !== false, v => set('show', v)),
      h('button', { class: 'mute', style: 'font-size:11px;margin-left:auto', disabled: used || chars().length <= 1, title: used ? 'タイムラインで使用中のキャラクターは削除できません' : '', onClick: () => { P().chars = chars().filter(c => c !== ch); S.ui.charEdit = null; touch(); } }, '削除')));
}
function lineEditor(lines) {
  const v = lines[0]; const same = k => (lines.every(x => (x[k] || 'none') === (v[k] || 'none')) ? v[k] || 'none' : '');
  const sel = (key, label, opts, cur) => line(label, h('select', { class: 'field', 'aria-label': label, onChange: e => editLines(lines, key, e.target.value) }, cur === '' && h('option', { value: '', selected: true, disabled: true }, '（混在）'), opts.map(([val, l]) => h('option', { value: val, selected: cur === val }, l))));
  const emoCur = lines.every(x => (x.emotion || 'normal') === (v.emotion || 'normal')) ? v.emotion || 'normal' : '';
  return h('div', { class: 'psec' },
    h('div', { class: 'plabel' }, h('span', {}, `選択中のセリフ${lines.length > 1 ? `（${lines.length}行）` : ''}`), v.aiDir && h('span', { class: 'put' }, '◆ AIが設定')),
    lines.length === 1 && h('div', { class: 'dim ell', style: 'font-size:11.5px' }, `${charById(v.charId)?.name || ''}：${lineText(v)}`),
    sel('emotion', '表情', Object.entries(EMOTIONS).map(([k, x]) => [k, x[0]]), emoCur),
    sel('fx', '動き', Object.entries(FX), same('fx')),
    sel('se', '効果音', [['none', 'なし'], ...(S.ui.seList || []).map(s => [s.name, s.name + (s.builtin ? '' : '（自分の音）')])], same('se')),
    v.se && btn('効果音を試聴', async () => { const s = (await loadSe()).find(x => x.name === v.se); if (s) playFile(s.path); }, { class: 'sm', style: 'align-self:flex-start' }));
}
export function scriptPanel() {
  const cs = chars(); const st = S.tts; if (!st) loadTts(); if (!S.profiles) loadProfiles();
  if (!S.ui.seList) { S.ui.seList = []; loadSe().then(l => { S.ui.seList = l; refresh('left'); }); }
  const info = () => { const p = parseScript(P().script); return p.lines.length ? `${p.lines.length}行 · ${[...new Set(p.lines.map(l => l.name))].join('、')}${p.newNames.length ? `（新しいキャラクター：${p.newNames.join('、')}）` : ''}${p.lines.some(l => l.at != null) ? ' · 時刻指定あり' : ''}${p.warn.length ? ` · 要確認 ${p.warn.length}件（ここにマウスを置くと表示）` : ''}` : '「名前：セリフ」の形で1行ずつ書きます。台本ファイルをドロップしても読み込めます。'; };
  const infoEl = h('span', { class: 'mute', style: 'font-size:10.5px;line-height:1.5', title: parseScript(P().script).warn.join('\n') }, info());
  const busy = S.ui.ttsBusy, dir = S.ui.dirBusy, sel = selectedLines(), nEx = examples().length, hasLines = P().clips.some(c => c.charId && c.kind === 'audio');
  const engine = !st ? '音声エンジンを確認中…' : st.voicevox.ok ? `VOICEVOX に接続済み（${st.voicevox.speakers.length}キャラクター）` : st.sapi.length ? 'VOICEVOX は起動していません。Windows 標準の音声を使います。' : '使える音声が見つかりません。';
  const model = S.sys?.llm?.models?.[0]?.name;
  if (S.ui.scriptSel) { const r = S.ui.scriptSel; S.ui.scriptSel = null; setTimeout(() => { const ta = document.querySelector('#left textarea[aria-label="台本"]'); if (ta) { ta.focus(); ta.setSelectionRange(r[0], r[1]); ta.scrollTop = ta.scrollHeight; } }, 0); }
  return [
    h('div', { class: 'phead' }, h('span', {}, '台本'), h('div', { class: 'row', style: { marginLeft: 'auto', gap: '2px' } },
      h('button', { class: 'iconbtn sm', title: '台本ファイル', 'aria-label': '台本ファイルのメニュー', onClick: e => emit('menu', { e, items: [['台本ファイルを開く…', () => openScriptFile()], ['台本を保存…', saveScriptFile], ['YMM4用CSVで書き出す…', exportYmm4Csv], ['切り出し表（cuts.json）を読み込む…', () => applyCuts()], null, ['キャラクター設定ファイルを開く', () => api.openPath('profiles')], ['制作フォルダー（projects）を開く', () => api.openPath('projects')], ['学習データのフォルダーを開く', () => api.openPath('training')]] }) }, '⋯'),
      h('button', { class: 'iconbtn sm', title: 'パネルを閉じる', 'aria-label': 'パネルを閉じる', onClick: () => { S.ui.left = null; emit('layout'); refresh(); } }, '«'))),
    h('div', { class: 'pscroll' },
      sel.length > 0 && lineEditor(sel),
      h('div', { class: 'psec' },
        h('div', { class: 'plabel' }, h('span', {}, 'キャラクター'), h('button', { class: 'blue', onClick: () => { const c = newChar('キャラ' + (cs.length + 1), cs.length); cs.push(c); S.ui.charEdit = c.id; touch(); } }, '＋ 追加')),
        cs.map((ch, i) => [
          h('button', { class: 'lrow' + (S.ui.charEdit === ch.id ? ' on' : ''), style: 'width:100%;gap:8px;padding:5px 8px', 'aria-expanded': S.ui.charEdit === ch.id, onClick: () => { S.ui.charEdit = S.ui.charEdit === ch.id ? null : ch.id; refresh('left'); } },
            h('span', { class: 'dot', style: { background: ch.outline, width: '10px', height: '10px' } }), h('span', { style: 'font-weight:500' }, ch.name),
            h('span', { class: 'mute ell grow', style: 'font-size:10.5px;text-align:right' }, st ? voiceLabel(ch, i) : ''), h('span', { class: 'mute' }, S.ui.charEdit === ch.id ? '▾' : '▸')),
          S.ui.charEdit === ch.id && charEditor(ch, i)]),
        check('立ち絵を使わない（音声と字幕だけ）', !!P().noTachie, v => { P().noTachie = v; touch(); }, '立ち絵をプレビューにも書き出しにも出しません。動きの演出も付きません。'),
        h('div', { class: 'row mute', style: 'font-size:10.5px;gap:6px;line-height:1.5' }, h('span', { class: 'dot', style: { background: st?.voicevox.ok ? 'var(--green)' : 'var(--yellow)', flex: 'none' } }), h('span', { class: 'grow' }, engine), h('button', { class: 'blue', style: 'flex:none', onClick: () => loadTts(true) }, '再確認'))),
      h('div', { class: 'psec' },
        h('div', { class: 'plabel' }, h('span', {}, '台本'), P().scriptFile && h('span', { class: 'ell', style: 'max-width:62%', title: P().scriptFile }, P().scriptFile.split(/[\\/]/).pop())),
        h('textarea', { class: 'field', rows: 8, style: 'resize:vertical;font-size:12px', 'aria-label': '台本', placeholder: '霊夢：ゆっくり霊夢です。\n魔理沙：ゆっくり魔理沙だぜ。\n霊夢：今日はこのゲームを遊んでいくよ。', value: P().script || '', onKeydown: e => e.stopPropagation(), onInput: e => { P().script = e.target.value; infoEl.textContent = info(); S.saved = false; emit('dirty'); } }),
        infoEl,
        line('行の間隔', h('select', { class: 'field', 'aria-label': '行の間隔', onChange: e => { P().lineGap = Number(e.target.value); S.saved = false; emit('dirty'); } }, [0, 0.15, 0.25, 0.4, 0.6].map(v => h('option', { value: v, selected: (P().lineGap ?? 0.25) === v }, v ? `${v}秒` : 'なし')))),
        busy ? h('div', { class: 'row put ttsp', style: 'font-size:11.5px;height:28px' }, `音声を合成中… ${busy.done} / ${busy.total}`)
          : btn('再生位置から音声と字幕を生成', generateFromScript, { class: 'primary', style: 'justify-content:center', title: '台本の一部を選択していると、その部分だけを生成します。@ 付きの行は指定の時刻に置きます。' }),
        model && check('生成したら、続けてAIが演出も付ける', P().autoDirect !== false, v => { P().autoDirect = v; S.saved = false; emit('dirty'); }),
        btn('作成済みの音声ファイルを並べる…', importVoiceFiles, { class: 'sm', style: 'justify-content:center', title: '別のソフトで書き出した音声（と同じ名前の .txt）を読み込んで、字幕と一緒に並べます' })),
      h('div', { class: 'psec', style: 'border-bottom:none' },
        h('div', { class: 'plabel' }, h('span', { class: 'put' }, 'AI演出 · ローカル'), h('span', {}, model || 'LLMなし')),
        h('input', { class: 'field', 'aria-label': '演出の方針', placeholder: '演出の方針（任意）例：テンション高め、効果音は控えめ', value: P().dirHint || '', onKeydown: e => e.stopPropagation(), onChange: e => { P().dirHint = e.target.value; S.saved = false; emit('dirty'); } }),
        dir ? h('div', { class: 'row put', style: 'font-size:11.5px;height:28px' }, `AIが演出を考え中… ${dir.done} / ${dir.total}`)
          : btn(sel.length > 1 ? `選択した${sel.length}行にAIで演出を付ける` : 'AIで演出を付ける（表情・動き・効果音）', () => directWithAi(), { style: 'justify-content:center;color:var(--put);border-color:oklch(0.74 0.13 300 / 0.45)', disabled: !hasLines || !model }),
        vidCtl(model),
        h('div', { class: 'mute', style: 'font-size:10.5px;line-height:1.6' }, 'セリフごとに表情・動き・効果音を選びます。タイムラインでセリフを選ぶと手で直せます。直した内容は好みとして覚え、次回のAIへの指示に含めます。'),
        nEx > 0 && h('div', { class: 'row mute', style: 'font-size:10.5px;justify-content:space-between' }, h('span', {}, `覚えている修正：${nEx}件`), h('button', { class: 'blue', onClick: () => { try { localStorage.removeItem(EX_KEY); } catch {} refresh('left'); } }, '忘れる'))))
  ];
}
