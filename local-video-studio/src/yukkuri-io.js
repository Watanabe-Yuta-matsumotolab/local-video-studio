// ゆっくり実況：台本ファイルの読み書き（YMM4用CSVを含む）、キャラクター設定、実況映像からのセリフ作成、学習データ
import { S, P, api, uid, clip, media, emit, refresh, toast, job, clamp, placeMedia, addText, commit } from './core.js';
import { importPaths } from './panels.js';
import { chars, charById, EMOTIONS, FX, loadSe, voiceClips, lineText } from './yukkuri.js';

// ---------- 台本の書式（Skill の yukkuri-script と共通） ----------
//   名前：セリフ {表情 動き 効果音}   … {} の中は任意。表示名か短い別名で書く
//   @01:23 名前：セリフ             … タイムラインのその時刻に置く（前と重なるときは後ろへずらす）
//   ## 見出し                        … その位置にマーカーを置く
//   # コメント、// コメント          … 読まない
//   先頭の --- 〜 --- は情報欄（title, genre, target など）
const SE_FALLBACK = ['ピコン', 'ドン', 'ガーン', 'キラーン', 'びっくり', 'ブブー', 'ピンポン'];
const EMO_ALIAS = [['普通', 'normal'], ['通常', 'normal'], ['笑顔', 'joy'], ['嬉', 'joy'], ['うれし', 'joy'], ['楽し', 'joy'], ['怒', 'anger'], ['悲', 'sad'], ['泣', 'sad'], ['驚', 'surprise'], ['ドヤ', 'smug'], ['照', 'shy'], ['焦', 'panic'], ['困', 'panic'], ['呆', 'jito'], ['ジト', 'jito']];
const FX_ALIAS = [['跳ね', 'jump'], ['震え', 'shake'], ['ぶるぶる', 'shake'], ['回転', 'spin'], ['くるくる', 'spin'], ['頷', 'nod'], ['反転', 'turn'], ['振り向', 'turn'], ['寄る', 'zoom'], ['ずいっと', 'zoom'], ['ズーム', 'zoom']];
export const seNames = () => (S.ui.seList?.length ? S.ui.seList.map(s => s.name) : SE_FALLBACK);
function matchDir(tok, ses) {
  if (ses.includes(tok)) return ['se', tok];
  for (const [k, v] of Object.entries(EMOTIONS)) if (v[0] === tok) return ['emotion', k];
  for (const [k, v] of Object.entries(FX)) if (k !== 'none' && (v === tok || v.startsWith(tok))) return ['fx', k];
  for (const [a, k] of FX_ALIAS) if (tok.includes(a)) return ['fx', k];
  for (const [a, k] of EMO_ALIAS) if (tok.includes(a)) return ['emotion', k];
  return null;
}
export function parseScript(text) {
  const cs = chars(); const lines = [], newNames = [], warn = [], meta = {}; let cur = cs[0]?.name || '', scene = null;
  let body = String(text || '').replace(/^﻿/, ''); let off = 0;
  const fm = body.match(/^\s*---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (fm) { for (const l of fm[1].split(/\r?\n/)) { const m = l.match(/^\s*([\w-]+)\s*:\s*(.+)$/); if (m) meta[m[1]] = m[2].trim(); } off = fm[0].split(/\r?\n/).length - 1; body = body.slice(fm[0].length); }
  const ses = seNames();
  body.split(/\r?\n/).forEach((raw, k) => {
    const no = k + 1 + off; let line = raw.trim(); if (!line) return;
    const hm = line.match(/^##+\s*(.+)$/); if (hm) { scene = hm[1].trim(); return; }
    if (line.startsWith('#') || line.startsWith('//')) return;
    let at = null; const am = line.match(/^@(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s*/);
    if (am) { at = Number(am[1] || 0) * 3600 + Number(am[2]) * 60 + Number(am[3]); line = line.slice(am[0].length); }
    const dir = {};
    line = line.replace(/\s*[{｛]([^}｝]*)[}｝]\s*$/, (_, inner) => {
      for (const tok of inner.split(/[\s,、／/]+/).filter(Boolean)) { const r = matchDir(tok, ses); if (r) dir[r[0]] = r[1]; else warn.push(`${no}行目：「${tok}」は表情・動き・効果音のどれにも当たりません`); }
      return '';
    });
    const m = line.match(/^([^：:「\s]{1,10})\s*[：:]\s*(.+)$/) || line.match(/^([^：:「\s]{1,10})「(.+?)」?$/);
    let said = line;
    if (m) { cur = m[1]; said = m[2].trim(); if (!cs.some(c => c.name === cur) && !newNames.includes(cur)) newNames.push(cur); }
    if (!said) return;
    if ([...said].length > 60) warn.push(`${no}行目：セリフが長すぎます（${[...said].length}文字。40文字までが目安）`);
    lines.push({ name: cur, text: said, at, dir: Object.keys(dir).length ? dir : null, scene, no }); scene = null;
  });
  return { lines, newNames, warn, meta };
}

// ---------- 台本ファイル ----------
// YMM4 の台本CSV：ヘッダーなし・1行1セリフ・「キャラクター名,セリフ」・UTF-8（BOM付き）
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.length >= 2 && r[1].trim());
}
const csvToScript = text => parseCsv(text.replace(/^﻿/, '')).map(r => `${r[0].trim()}：${r[1].trim()}`).join('\n') + '\n';
export async function openScriptFile(file) {
  const f = file || await api.pickScript(); if (!f) return false;
  let text; try { text = String(await api.readText(f)).replace(/^﻿/, ''); } catch (e) { toast('台本を読み込めません：' + e.message, 'err'); return false; }
  if (/\.csv$/i.test(f)) text = csvToScript(text);
  const p = parseScript(text); if (!p.lines.length) { toast('セリフが1行も見つかりませんでした', 'err'); return false; }
  P().script = text; P().scriptFile = f; if (p.meta.genre) P().genre = p.meta.genre; if (p.meta.direction) P().dirHint = p.meta.direction;
  // 同じフォルダーに切り出し表（cuts.json）があり、タイムラインがまだ空なら、先に録画を並べる
  const cj = f.replace(/[^\\/]+$/, 'cuts.json');
  if (!P().clips.some(c => c.track === 'V1') && await api.exists(cj)) await applyCuts(cj);
  S.ui.left = 'script'; S.saved = false; emit('dirty'); emit('layout'); refresh();
  toast(`台本を読み込みました（${p.lines.length}行${p.warn.length ? `・要確認 ${p.warn.length}件` : ''}）`, p.warn.length ? 'err' : '');
  return true;
}
export async function saveScriptFile() {
  if (!P().script?.trim()) return toast('台本が空です');
  const f = await api.pickSave({ title: '台本を保存', defaultPath: P().scriptFile && !/\.csv$/i.test(P().scriptFile) ? P().scriptFile : (await api.projectsDir()) + '\\' + (P().name || '台本') + '.txt', filters: [{ name: '台本（テキスト）', extensions: ['txt', 'md'] }] });
  if (!f) return; await api.writeText(f, P().script); P().scriptFile = f; S.saved = false; emit('dirty'); refresh('left'); toast('台本を保存しました');
}
export async function exportYmm4Csv() {
  const p = parseScript(P().script); if (!p.lines.length) return toast('台本が空です');
  const csv = '﻿' + p.lines.map(l => `${l.name},${l.text.replace(/,/g, '，').replace(/\r?\n/g, '')}`).join('\r\n') + '\r\n';
  const f = await api.pickSave({ title: 'YMM4用CSVで書き出す', defaultPath: (P().name || '台本') + '.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] }); if (!f) return;
  await api.writeText(f, csv); toast(`YMM4用CSVを書き出しました（${p.lines.length}行。表情・動き・効果音の指定は含みません）`);
}

// ---------- キャラクター設定（characters/profiles.json） ----------
export function loadProfiles(force = false) {
  if (S.profiles && !force) return Promise.resolve(S.profiles);
  return api.profiles().then(p => (S.profiles = p?.characters || {})).catch(() => (S.profiles = {})).finally(() => refresh('left'));
}
export function personaLine(name) {
  const p = S.profiles?.[name]; if (!p) return name;
  const role = P().genre && p.roles ? Object.entries(p.roles).find(([k]) => P().genre.includes(k))?.[1] : null;
  return `${name}：${p.summary || ''} 一人称「${p.firstPerson || '私'}」。語尾の例：${(p.endings || []).join('・')}。${(p.avoid || []).length ? `使わない言葉：${p.avoid.join('・')}。` : ''}${role ? `この動画での役割：${role}` : ''}`;
}

// ---------- 実況映像からセリフを作る（gemma4 の画像入力を使う） ----------
const fmtTime = t => { const m = Math.floor(t / 60), s = t - m * 60; return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`; };
export const selectedVideo = () => [...S.sel].map(clip).find(c => c?.kind === 'video') || null;
export async function jikkyouFromVideo(c = selectedVideo()) {
  const model = S.sys?.llm?.models?.[0]?.name; if (!model) return toast('ローカルLLM（Ollama）が見つかりません', 'err');
  if (!c) return toast('実況にする映像クリップをタイムラインで選んでください');
  const m = media(c.mediaId); if (!m || S.ui.vidBusy) return;
  const step = clamp(c.dur / 16, 2, 10), times = []; for (let x = Math.min(0.5, c.dur / 2); x < c.dur && times.length < 24; x += step) times.push(x);
  const status = s => { S.ui.vidBusy = s; const el = document.querySelector('#left .vidp'); if (el) el.textContent = s; else refresh('left'); };
  status(`映像を見ています… 0 / ${times.length}`);
  try {
    await loadProfiles(); const se = await loadSe(); const names = chars().map(ch => ch.name);
    const frames = []; for (const x of times) frames.push({ t: x, img: await api.thumb(m.path, c.in + x, 512) });
    const events = [];
    for (let i = 0; i < frames.length; i += 6) {
      const part = frames.slice(i, i + 6);
      const r = await job('AIが映像を確認中', () => api.llm({ model, images: part.map(f => f.img),
        system: 'あなたはゲーム実況動画の構成作家です。渡された画像は、ゲームプレイ映像から時刻順に切り出したフレームです。JSONだけを返します：{"events":[{"t":秒,"desc":"..."}]}',
        prompt: `各フレームの時刻（秒）は順に ${part.map(f => f.t.toFixed(1)).join(', ')} です。画面で起きていること（状況・変化・目立つもの）を、1フレームにつき30文字以内の日本語で書いてください。見えないことは推測しないでください。` }));
      for (const e of r?.events || []) if (e?.desc) events.push({ t: Number(e.t) || part[0].t, desc: String(e.desc).slice(0, 60) });
      status(`映像を見ています… ${Math.min(frames.length, i + 6)} / ${frames.length}`);
    }
    let speech = '';
    if (S.sys?.whisper && m.hasAudio) { try { speech = (await api.transcribe(m.path, { from: c.in, to: c.in + c.dur })).map(x => `${(x.a - c.in).toFixed(1)}秒 ${x.text}`).join('\n'); } catch {} }
    status('セリフを考えています…');
    const r = await job('AIが実況セリフを作成中', () => api.llm({ model,
      system: ['あなたはゆっくり実況動画の台本作家です。ゲーム映像の出来事に合わせて、キャラクターの掛け合いを書きます。',
        'JSONだけを返します：{"lines":[{"t":秒,"name":"名前","text":"セリフ","emotion":"...","fx":"...","se":"..."}]}',
        'キャラクター：\n' + names.map(personaLine).join('\n'),
        'emotion：' + Object.entries(EMOTIONS).map(([k, v]) => `${k}=${v[0]}`).join(' / '),
        P().noTachie ? 'fx は必ず none。' : 'fx：' + Object.entries(FX).map(([k, v]) => `${k}=${v}`).join(' / '),
        'se：none / ' + se.map(s => s.name).join(' / '),
        `ルール：t は出来事の秒数に合わせ、0〜${c.dur.toFixed(0)} の範囲にする。1行は40文字以内。セリフ同士は3秒以上あける。映像に見えたことにだけ反応し、見えない情報を作らない。キャラクターの口調を守る。動きと効果音は控えめに。`,
        P().dirHint && `演出の方針：${P().dirHint}`].filter(Boolean).join('\n'),
      prompt: `映像の長さ：${c.dur.toFixed(1)}秒\n出来事：\n${events.map(e => `${e.t.toFixed(1)}秒 ${e.desc}`).join('\n') || '（読み取れませんでした）'}${speech ? '\nプレイヤーの発言：\n' + speech : ''}\nセリフは ${Math.max(3, Math.round(c.dur / 5))} 行前後にしてください。` }));
    const out = (r?.lines || []).filter(x => x?.text && names.includes(x.name)).sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
    if (!out.length) throw new Error('使えるセリフが返ってきませんでした');
    const text = out.map(x => {
      const tags = [EMOTIONS[x.emotion] && x.emotion !== 'normal' ? EMOTIONS[x.emotion][0] : '', !P().noTachie && FX[x.fx] && x.fx !== 'none' ? FX[x.fx] : '', se.some(s => s.name === x.se) ? x.se : ''].filter(Boolean);
      return `@${fmtTime(c.start + clamp(Number(x.t) || 0, 0, c.dur))} ${x.name}：${String(x.text).replace(/\s+/g, ' ')}${tags.length ? ` {${tags.join(' ')}}` : ''}`;
    }).join('\n');
    P().script = (P().script?.trim() ? P().script.replace(/\s*$/, '') + '\n\n' : '') + `## 実況：${m.name}\n${text}\n`;
    S.ui.scriptSel = [P().script.length - text.length - 1, P().script.length - 1];
    S.saved = false; emit('dirty');
    toast(`${out.length}行の実況セリフを台本に追加しました。内容を確かめてから「音声と字幕を生成」を押してください。`, 'ai');
  } catch (e) { toast('実況セリフを作れませんでした：' + e.message, 'err'); }
  finally { S.ui.vidBusy = null; refresh('left'); }
}

// ---------- 学習データ（書き出しが成功するたびに、このプロジェクトの最新版で上書き） ----------
export async function saveTraining() {
  const vc = voiceClips(); if (!vc.length) return null;
  P().id ||= uid('p'); await loadProfiles();
  const names = [...new Set(vc.map(v => charById(v.charId)?.name).filter(Boolean))];
  const meta = { project: P().name, genre: P().genre || null, lines: vc.length, editedByHand: vc.filter(v => !v.aiDir).length, savedAt: new Date().toISOString() };
  const dir = { messages: [
    { role: 'system', content: 'あなたはゆっくり実況動画の演出家です。台本の各行に表情（emotion）・立ち絵の動き（fx）・効果音（se）を選び、JSONだけを返します。' },
    { role: 'user', content: 'キャラクター：\n' + names.map(personaLine).join('\n') + '\n台本：\n' + vc.map((v, i) => `${i + 1} ${charById(v.charId)?.name || ''}：${lineText(v)}`).join('\n') },
    { role: 'assistant', content: JSON.stringify({ lines: vc.map((v, i) => ({ i: i + 1, emotion: v.emotion || 'normal', fx: v.fx || 'none', se: v.se || 'none' })) }) }], meta };
  const saved = [await api.saveTraining('direction', P().id, [dir])];
  // 台本：Skill が作った企画書（台本と同じフォルダの plan.md）があれば、企画→台本の組として残す
  if (P().script?.trim() && P().scriptFile) {
    try {
      const plan = await api.readText(P().scriptFile.replace(/[^\\/]+$/, 'plan.md'));
      saved.push(await api.saveTraining('script', P().id, [{ messages: [
        { role: 'system', content: 'あなたはゆっくり動画の台本作家です。企画書から Local Video Studio 形式の台本を書きます。' },
        { role: 'user', content: String(plan) }, { role: 'assistant', content: P().script }], meta }]));
    } catch {}
  }
  return saved;
}

// ---------- 切り出し表（cuts.json）：録画から使う区間を、V1 の末尾に順に並べる ----------
// { "source": "録画のパス", "gameAudioDb": -10, "credits": "画面上部に最後の5秒出す文字", "cuts": [{ "in": 秒, "out": 秒, "label": "場面名" }] }
export async function applyCuts(file) {
  if (!file) { file = await api.pickOpen({ title: '切り出し表を読み込む', filters: [{ name: '切り出し表', extensions: ['json'] }] }); if (!file) return 0; }
  let j; try { j = JSON.parse(String(await api.readText(file)).replace(/^﻿/, '')); } catch (e) { toast('切り出し表を読めません：' + e.message, 'err'); return 0; }
  const cuts = (j.cuts || []).filter(c => Number(c.out) > Number(c.in));
  if (!j.source || !cuts.length) { toast('切り出し表に録画か区間がありません', 'err'); return 0; }
  if (!(await api.exists(j.source))) { toast('録画が見つかりません：' + j.source, 'err'); return 0; }
  await importPaths([j.source]); const m = P().media.find(x => x.path === j.source); if (!m) return 0;
  let t = P().clips.filter(c => c.track === 'V1').reduce((x, c) => Math.max(x, c.start + c.dur), 0); const t0 = t;
  for (const c of cuts) {
    for (const id of placeMedia(m, t, { srcIn: Number(c.in), dur: Number(c.out) - Number(c.in), vTrack: 'V1', aTrack: 'A1' })) { const k = clip(id); if (k?.kind === 'audio') k.gain = j.gameAudioDb ?? -10; }
    t += Number(c.out) - Number(c.in);
  }
  if (j.credits) { const cr = addText('V3', Math.max(0, t - 5), Math.min(5, t), String(j.credits), 'lower'); cr.style.size = 28; cr.style.y = 0.06; }
  commit(`切り出し表から${cuts.length}場面を配置`); S.t = t0; emit('seek');
  toast(`録画から${cuts.length}場面（${Math.round(t - t0)}秒）を並べました`);
  return cuts.length;
}
