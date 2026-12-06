// Local Video Studio — Electron メインプロセス
// 役割：ウィンドウ、ファイルダイアログ、ffmpeg/ffprobe の実行、書き出し、
//       ローカル音声認識（Whisper）、ローカルLLM（Ollama）との通信。
const { app, BrowserWindow, ipcMain, dialog, utilityProcess, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');

let win = null;
const FF = process.env.LVS_FFMPEG || 'ffmpeg';
const FP = process.env.LVS_FFPROBE || 'ffprobe';
const OLLAMA = { host: '127.0.0.1', port: 11434 };
const WHISPER_MODEL = 'onnx-community/whisper-small';

const userDir = () => app.getPath('userData');
const dirOf = name => { const d = path.join(userDir(), name); fs.mkdirSync(d, { recursive: true }); return d; };

// 外部通信の記録（何がいつ外に出たか）。初期状態は空。
const commsLogPath = () => path.join(userDir(), 'comms-log.json');
function readComms() { try { return JSON.parse(fs.readFileSync(commsLogPath(), 'utf8')); } catch { return []; } }
function logComms(entry) {
  const all = readComms(); all.unshift({ time: Date.now(), ...entry });
  fs.writeFileSync(commsLogPath(), JSON.stringify(all.slice(0, 200), null, 1));
  win?.webContents.send('comms', all);
}

// ---------- プロセス実行 ----------
function run(cmd, args, { onStderr, onStdout, binary = false, cwd, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, cwd });
    const out = []; let err = '';
    p.stdout.on('data', d => { if (onStdout) onStdout(d); else out.push(d); });
    p.stderr.on('data', d => { const s = d.toString(); if (onStderr) onStderr(s); err = (err + s).slice(-20000); });
    p.on('error', e => reject(new Error(`${cmd} を起動できません: ${e.message}`)));
    p.on('close', code => {
      const buf = Buffer.concat(out);
      if (code === 0) resolve({ stdout: binary ? buf : buf.toString(), stderr: err });
      else reject(new Error(`${cmd} が失敗しました (code ${code})\n${err.slice(-1500)}`));
    });
    if (signal) signal.kill = () => { try { p.kill(); } catch {} };
  });
}

// ---------- 素材の解析 ----------
const IMG = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'];
const PLAYABLE_V = ['h264', 'vp8', 'vp9', 'av1', 'theora'];

async function probe(file) {
  const st = fs.statSync(file);
  const ext = path.extname(file).toLowerCase();
  const { stdout } = await run(FP, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const j = JSON.parse(stdout);
  const v = (j.streams || []).find(s => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const a = (j.streams || []).find(s => s.codec_type === 'audio');
  const isImg = IMG.includes(ext);
  let fps = 30;
  if (v?.avg_frame_rate && v.avg_frame_rate !== '0/0') { const [n, d] = v.avg_frame_rate.split('/').map(Number); if (d) fps = n / d; }
  const rot = Number(v?.side_data_list?.find(s => s.rotation !== undefined)?.rotation || 0);
  let w = v?.width || 0, h = v?.height || 0;
  if (Math.abs(rot) === 90 || Math.abs(rot) === 270) [w, h] = [h, w];
  return {
    path: file, name: path.basename(file), size: st.size, mtime: st.mtimeMs,
    kind: isImg ? 'image' : (v ? 'video' : 'audio'),
    duration: isImg ? 0 : Number(j.format?.duration || v?.duration || a?.duration || 0),
    width: w, height: h, fps: Math.round(fps * 100) / 100,
    hasVideo: !!v, hasAudio: !!a && !isImg,
    vcodec: v?.codec_name || '', acodec: a?.codec_name || '',
    needsProxy: !!v && !isImg && !PLAYABLE_V.includes(v.codec_name)
  };
}

async function thumb(file, t = 0, width = 240) {
  const args = ['-v', 'error'];
  if (t > 0) args.push('-ss', String(t));
  args.push('-i', file, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '5', '-');
  const { stdout } = await run(FF, args, { binary: true });
  return stdout.length ? 'data:image/jpeg;base64,' + stdout.toString('base64') : '';
}

// 波形：毎秒 RATE 個のピーク（0〜255）
async function waveform(file) {
  const RATE = 50, SR = 8000, step = SR / RATE;
  const peaks = []; let carry = Buffer.alloc(0), max = 0, n = 0;
  await run(FF, ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(SR), '-f', 's16le', '-'], {
    onStdout: d => {
      const b = carry.length ? Buffer.concat([carry, d]) : d;
      const len = b.length - (b.length % 2);
      for (let i = 0; i < len; i += 2) {
        const v = Math.abs(b.readInt16LE(i)); if (v > max) max = v;
        if (++n >= step) { peaks.push(Math.min(255, Math.round(Math.sqrt(max / 32768) * 255))); max = 0; n = 0; }
      }
      carry = b.subarray(len);
    }
  });
  return { rate: RATE, peaks };
}

// 無音検出（ffmpeg silencedetect）。from/to は素材内の秒。
async function silence(file, { from = 0, to = null, noise = -35, min = 0.8 } = {}) {
  const args = ['-v', 'info', '-nostats'];
  if (from > 0) args.push('-ss', String(from));
  if (to != null) args.push('-t', String(Math.max(0.05, to - from)));
  args.push('-i', file, '-vn', '-af', `silencedetect=noise=${noise}dB:d=${min}`, '-f', 'null', '-');
  let log = '';
  await run(FF, args, { onStderr: s => { log += s; } });
  const out = []; let cur = null;
  for (const line of log.split(/\r?\n/)) {
    let m = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (m) { cur = Math.max(0, Number(m[1])); continue; }
    m = line.match(/silence_end:\s*([\d.]+)/);
    if (m && cur != null) { out.push({ a: from + cur, b: from + Number(m[1]) }); cur = null; }
  }
  if (cur != null && to != null) out.push({ a: from + cur, b: to });
  return out.filter(s => s.b - s.a >= min * 0.98);
}

// ラウドネス（LUFS）
async function loudness(file) {
  let log = '';
  await run(FF, ['-v', 'info', '-nostats', '-i', file, '-vn', '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], { onStderr: s => { log += s; } });
  const m = log.match(/Integrated loudness:[\s\S]*?I:\s*(-?[\d.]+)\s*LUFS/);
  return m ? Number(m[1]) : null;
}

// プロキシ（Chromiumで再生できないコーデック用）
async function makeProxy(file, id) {
  const out = path.join(dirOf('proxies'), id + '.mp4');
  if (fs.existsSync(out)) return out;
  const dur = (await probe(file)).duration || 1;
  const tmp = out + '.part.mp4';
  await run(FF, ['-y', '-v', 'error', '-progress', 'pipe:1', '-i', file, '-vf', 'scale=-2:720', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', tmp], {
    onStdout: d => { const m = d.toString().match(/out_time_us=(\d+)/); if (m) win?.webContents.send('proxy-progress', { id, p: Math.min(1, Number(m[1]) / 1e6 / dur) }); }
  });
  fs.renameSync(tmp, out);
  return out;
}

// ---------- 書き出し ----------
const assTime = t => { t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return `${h}:${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`; };
const assColor = (hex, alpha = 0) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex || '#ffffff') || [0, 'ff', 'ff', 'ff']; return `&H${alpha.toString(16).padStart(2, '0')}${m[3]}${m[2]}${m[1]}`.toUpperCase(); };

function buildAss(job) {
  const { width: W, height: H } = job;
  const k = H / 1080;
  const head = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Plain,Yu Gothic,48,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,5,0,0,0,1\nStyle: Box,Yu Gothic,48,&H00FFFFFF,&H00FFFFFF,&H73000000,&H73000000,0,0,0,0,100,100,0,0,3,8,0,5,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  const lines = job.texts.map(c => {
    const s = c.style || {};
    const size = Math.round((s.size || 44) * k);
    const x = Math.round((s.x ?? 0.5) * W), y = Math.round((s.y ?? 0.86) * H);
    const box = s.box !== false;
    const tags = [`\\an5`, `\\pos(${x},${y})`, `\\fn${s.font || 'Yu Gothic'}`, `\\fs${Math.round(size * 1.34)}`, `\\b${s.bold ? 1 : 0}`, `\\1c${assColor(s.color || '#ffffff').replace(/^&H00/, '&H')}&`];
    if (box) tags.push('\\bord' + Math.round(size * 0.22), '\\shad0');
    else if (s.outline) tags.push('\\bord' + Math.max(3, Math.round(size * 0.09)), '\\shad0', `\\3c${assColor(s.outline).replace(/^&H00/, '&H')}&`);
    else tags.push('\\bord' + Math.max(2, Math.round(size * 0.06)), '\\shad0', '\\3c&H000000&');
    const text = String(c.text || '').replace(/\r?\n/g, '\\N').replace(/[{}]/g, '');
    return `Dialogue: ${c.layer || 0},${assTime(c.start - job.from)},${assTime(c.start + c.dur - job.from)},${box ? 'Box' : 'Plain'},,0,0,0,,{${tags.join('')}}${text}`;
  });
  return '\ufeff' + head + lines.join('\n') + '\n';
}

function buildExportArgs(job, assName) {
  const { width: W, height: H, fps, from, to } = job;
  const D = to - from;
  const args = ['-y', '-v', 'error', '-progress', 'pipe:1', '-nostats'];
  const fc = [];
  args.push('-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${fps}:d=${D.toFixed(3)}`);
  args.push('-f', 'lavfi', '-t', D.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo');
  let n = 2, vLast = '0:v';
  // 範囲に合わせてクリップを切り詰める
  const clipIn = c => {
    let start = c.start, src = c.in, dur = c.dur;
    if (start < from) { src += from - start; dur -= from - start; start = from; }
    if (start + dur > to) dur = to - start;
    return dur > 0.01 ? { ...c, start: start - from, in: src, dur } : null;
  };
  job.video.map(clipIn).filter(Boolean).forEach((c, i) => {
    if (c.image) args.push('-loop', '1', '-t', c.dur.toFixed(3), '-i', c.path);
    else args.push('-ss', c.in.toFixed(3), '-t', c.dur.toFixed(3), '-i', c.path);
    // 配置：xf.s 倍の枠に収め、余白は透明にして、中心 (xf.x, xf.y) に重ねる
    const xf = c.xf || { x: 0.5, y: 0.5, s: 1 }; const ev2 = v => Math.max(2, Math.round(v / 2) * 2);
    const bw = ev2(W * xf.s), bh = ev2(H * xf.s), ox = Math.round(xf.x * W - bw / 2), oy = Math.round(xf.y * H - bh / 2);
    const f = [`scale=${bw}:${bh}:force_original_aspect_ratio=decrease`, 'format=yuva420p', `pad=${bw}:${bh}:(ow-iw)/2:(oh-ih)/2:color=black@0`, 'setsar=1', `fps=${fps}`];
    const g = c.grade || {};
    const br = g.brightness ?? 1, ct = g.contrast ?? 1, sa = g.saturation ?? 1;
    if (br !== 1) f.push(`colorchannelmixer=rr=${br}:gg=${br}:bb=${br}`);
    if (ct !== 1 || sa !== 1) f.push(`eq=contrast=${ct}:saturation=${sa}`);
    if (c.fadeIn > 0) f.push(`fade=t=in:st=0:d=${c.fadeIn}:alpha=1`);
    if (c.fadeOut > 0) f.push(`fade=t=out:st=${Math.max(0, c.dur - c.fadeOut).toFixed(3)}:d=${c.fadeOut}:alpha=1`);
    if ((c.opacity ?? 1) < 1) f.push(`colorchannelmixer=aa=${c.opacity}`);
    f.push(`setpts=PTS-STARTPTS+${c.start.toFixed(3)}/TB`);
    fc.push(`[${n}:v]${f.join(',')}[v${i}]`);
    fc.push(`[${vLast}][v${i}]overlay=${ox}:${oy}:eof_action=pass:enable='between(t,${c.start.toFixed(3)},${(c.start + c.dur).toFixed(3)})'[b${i}]`);
    vLast = `b${i}`; n++;
  });
  (job.sprites || []).forEach((sp, i) => {
    args.push('-f', 'concat', '-safe', '0', '-i', `sprite${i}.txt`);
    fc.push(`[${n}:v]fps=${fps},scale=${sp.w}:${sp.h},format=yuva420p[sp${i}]`);
    fc.push(`[${vLast}][sp${i}]overlay=${sp.x}:${sp.y}:eof_action=pass[bs${i}]`);
    vLast = `bs${i}`; n++;
  });
  if (assName) { fc.push(`[${vLast}]subtitles=${assName}[vsub]`); vLast = 'vsub'; }
  fc.push(`[${vLast}]format=yuv420p[vout]`);
  const aIn = ['[1:a]'];
  job.audio.map(clipIn).filter(Boolean).forEach((c, i) => {
    args.push('-ss', c.in.toFixed(3), '-t', c.dur.toFixed(3), '-i', c.path);
    const f = ['aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo'];
    if (c.denoise) f.push('afftdn=nr=14:nf=-40');
    if ((c.gain ?? 0) !== 0) f.push(`volume=${c.gain}dB`);
    if (c.fadeIn > 0) f.push(`afade=t=in:st=0:d=${c.fadeIn}`);
    if (c.fadeOut > 0) f.push(`afade=t=out:st=${Math.max(0, c.dur - c.fadeOut).toFixed(3)}:d=${c.fadeOut}`);
    const ms = Math.round(c.start * 1000);
    if (ms > 0) f.push(`adelay=${ms}:all=1`);
    fc.push(`[${n}:a]${f.join(',')}[a${i}]`);
    aIn.push(`[a${i}]`); n++;
  });
  fc.push(`${aIn.join('')}amix=inputs=${aIn.length}:normalize=0:duration=first,alimiter=limit=0.97[aout]`);
  args.push('-filter_complex', fc.join(';'), '-map', '[vout]', '-map', '[aout]');
  if (job.encoder === 'h264_nvenc') args.push('-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(job.quality === 'high' ? 19 : 24), '-b:v', '0');
  else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', String(job.quality === 'high' ? 18 : 23));
  args.push('-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-t', D.toFixed(3), '-movflags', '+faststart', job.out);
  return args;
}

let exportSig = null;
async function runExport(job) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lvs-export-'));
  let assName = null;
  if (job.texts?.length) { assName = 'subs.ass'; fs.writeFileSync(path.join(tmp, assName), buildAss(job)); }
  (job.sprites || []).forEach((sp, i) => {
    const q = f => "file '" + f.split('\\').join('/').replace(/'/g, "'\\''") + "'";
    const lines = ['ffconcat version 1.0']; for (const fr of sp.frames) lines.push(q(fr.path), 'duration ' + fr.dur.toFixed(4));
    if (sp.frames.length) lines.push(q(sp.frames[sp.frames.length - 1].path));
    fs.writeFileSync(path.join(tmp, `sprite${i}.txt`), lines.join('\n') + '\n');
  });
  const args = buildExportArgs(job, assName);
  fs.writeFileSync(path.join(tmp, 'command.txt'), args.join('\n'));
  exportSig = {};
  const D = job.to - job.from;
  try {
    await run(FF, args, { cwd: tmp, signal: exportSig, onStdout: d => { const m = d.toString().match(/out_time_us=(\d+)/g); if (m) win?.webContents.send('export-progress', Math.min(1, Number(m.pop().split('=')[1]) / 1e6 / D)); } });
    return { ok: true, out: job.out };
  } catch (e) {
    if (exportSig?.cancelled) { try { fs.unlinkSync(job.out); } catch {} return { ok: false, cancelled: true }; }
    return { ok: false, error: e.message };
  } finally { exportSig = null; fs.rm(tmp, { recursive: true, force: true }, () => {}); }
}

// ---------- ローカル音声認識（Whisper / transformers.js） ----------
let asr = null, asrSeq = 0; const asrWait = new Map();
const modelDir = () => dirOf('models');
function whisperInstalled() { return fs.existsSync(path.join(modelDir(), ...WHISPER_MODEL.split('/'), 'config.json')); }
function modelSize() {
  let total = 0;
  const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else total += fs.statSync(p).size; } };
  try { walk(modelDir()); } catch {}
  return total;
}
function asrProc() {
  if (asr) return asr;
  asr = utilityProcess.fork(path.join(__dirname, 'whisper-worker.js'), [], { serviceName: 'lvs-whisper' });
  asr.on('message', m => {
    if (m.type === 'progress') win?.webContents.send('asr-progress', m);
    else if (m.id && asrWait.has(m.id)) { const { resolve, reject } = asrWait.get(m.id); asrWait.delete(m.id); m.error ? reject(new Error(m.error)) : resolve(m.result); }
  });
  asr.on('exit', () => { asr = null; for (const { reject } of asrWait.values()) reject(new Error('音声認識プロセスが終了しました')); asrWait.clear(); });
  return asr;
}
function asrCall(cmd, payload) {
  return new Promise((resolve, reject) => { const id = ++asrSeq; asrWait.set(id, { resolve, reject }); asrProc().postMessage({ id, cmd, model: WHISPER_MODEL, cacheDir: modelDir(), ...payload }); });
}
async function transcribe(file, { from = 0, to = null, language = 'japanese' } = {}) {
  if (!whisperInstalled()) throw new Error('音声認識モデルが未導入です');
  const args = ['-v', 'error'];
  if (from > 0) args.push('-ss', String(from));
  if (to != null) args.push('-t', String(to - from));
  args.push('-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-');
  const { stdout } = await run(FF, args, { binary: true });
  const audio = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.length / 4));
  const chunks = await asrCall('transcribe', { audio, language });
  return chunks.map(c => ({ a: from + c.a, b: from + c.b, text: c.text })).filter(c => c.text && c.b > c.a);
}

// ---------- ローカルLLM（Ollama・127.0.0.1のみ） ----------
function ollamaReq(method, p, body, timeout = 180000) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ ...OLLAMA, path: p, method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}, timeout }, res => {
      const b = []; res.on('data', d => b.push(d)); res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(b).toString())); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('ローカルLLMが応答しません')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}
async function llmStatus() {
  try { const j = await ollamaReq('GET', '/api/tags', null, 1500); return { ok: true, models: (j.models || []).map(m => ({ name: m.name, size: m.size })) }; }
  catch { return { ok: false, models: [] }; }
}
async function llm({ model, prompt, system, json = true, images = null }) {
  // モデルの読み込み直後に GPU の初期化で失敗することがあるため、少し待って再試行する
  let j; const sleep = ms => new Promise(r => setTimeout(r, ms));
  for (let k = 0; k < 3; k++) { j = await llmOnce({ model, prompt, system, json, images }); if (!j.error || !/terminated|CUDA|llama-server/i.test(j.error)) break; await sleep(2000); }
  if (j.error) throw new Error(j.error);
  const text = j.message?.content || '';
  if (!json) return text;
  try { return JSON.parse(text); } catch { const m = text.match(/\{[\s\S]*\}/); if (m) return JSON.parse(m[0]); throw new Error('LLMの応答を解釈できませんでした'); }
}
async function llmOnce({ model, prompt, system, json, images }) {
  return ollamaReq('POST', '/api/chat', { model, stream: false, think: false, format: json ? 'json' : undefined, options: { temperature: 0.3 }, messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt, ...(images?.length ? { images: images.map(x => String(x).replace(/^data:[^,]+,/, '')) } : {}) }] });
}

// ---------- 音声合成（VOICEVOX・127.0.0.1 のみ ／ Windows 標準の音声） ----------
const VOICEVOX = { host: '127.0.0.1', port: Number(process.env.LVS_VOICEVOX_PORT) || 50021 };
function vvReq(method, p, body, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ ...VOICEVOX, path: p, method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}, timeout }, res => {
      const b = []; res.on('data', d => b.push(d)); res.on('end', () => { const buf = Buffer.concat(b); if (res.statusCode >= 400) reject(new Error('VOICEVOX: ' + buf.toString().slice(0, 200))); else resolve(buf); });
    });
    req.on('timeout', () => req.destroy(new Error('VOICEVOX が応答しません')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}
const PS = 'powershell.exe';
let sapiVoices = null;
async function ttsStatus() {
  const st = { voicevox: { ok: false, speakers: [] }, sapi: [] };
  try { const j = JSON.parse((await vvReq('GET', '/speakers', null, 1500)).toString()); st.voicevox = { ok: true, speakers: j.map(s => ({ name: s.name, styles: (s.styles || []).map(x => ({ id: x.id, name: x.name })) })) }; } catch {}
  if (!sapiVoices) {
    try {
      const { stdout } = await run(PS, ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }"]);
      sapiVoices = stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const [name, lang] = l.split('|'); return { name, lang }; });
    } catch { sapiVoices = []; }
  }
  st.sapi = sapiVoices;
  return st;
}
const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// items: [{ engine: 'voicevox'|'sapi', voice, text, speed, pitch }] → 生成した wav のパス（失敗した行は null）
async function tts(items) {
  const dir = dirOf('voices'); const out = new Array(items.length).fill(null); let done = 0;
  const tick = () => win?.webContents.send('tts-progress', { done: ++done, total: items.length });
  const fileFor = it => path.join(dir, crypto.createHash('md5').update(JSON.stringify([it.engine, it.voice, it.text, it.speed, it.pitch])).digest('hex').slice(0, 16) + '.wav');
  const sapi = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i]; const f = fileFor(it);
    if (fs.existsSync(f) && fs.statSync(f).size > 100) { out[i] = f; tick(); continue; }
    if (it.engine === 'voicevox') {
      try {
        const q = JSON.parse((await vvReq('POST', `/audio_query?text=${encodeURIComponent(it.text)}&speaker=${Number(it.voice)}`)).toString());
        q.speedScale = it.speed || 1; q.pitchScale = (it.pitch || 0) / 100 * 0.15;
        fs.writeFileSync(f, await vvReq('POST', `/synthesis?speaker=${Number(it.voice)}`, q, 120000)); out[i] = f;
      } catch (e) { console.error(e.message); }
      tick();
    } else {
      const pitch = Math.round(it.pitch || 0);
      sapi.push({ i, out: f, voice: it.voice || '', ssml: `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="ja-JP"><prosody rate="${Number(it.speed || 1).toFixed(2)}" pitch="${pitch >= 0 ? '+' : ''}${pitch}%">${xmlEsc(it.text)}</prosody></speak>` });
    }
  }
  if (sapi.length) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lvs-tts-')); const jobFile = path.join(tmp, 'job.json');
    fs.writeFileSync(jobFile, JSON.stringify(sapi), 'utf8');
    const script = `Add-Type -AssemblyName System.Speech; $items = Get-Content -Raw -Encoding UTF8 '${jobFile.replace(/'/g, "''")}' | ConvertFrom-Json; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; foreach ($it in $items) { try { if ($it.voice) { $s.SelectVoice($it.voice) }; $s.SetOutputToWaveFile($it.out); $s.SpeakSsml($it.ssml); $s.SetOutputToNull(); [Console]::Out.WriteLine('DONE ' + $it.i) } catch { [Console]::Out.WriteLine('FAIL ' + $it.i) } }; $s.Dispose()`;
    try {
      let buf = '';
      await run(PS, ['-NoProfile', '-NonInteractive', '-Command', script], { onStdout: d => { buf += d.toString(); let k; while ((k = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1); const m = line.match(/^(DONE|FAIL) (\d+)/); if (m) { if (m[1] === 'DONE') { const it = sapi.find(x => x.i === Number(m[2])); if (it) out[it.i] = it.out; } tick(); } } } });
    } finally { fs.rm(tmp, { recursive: true, force: true }, () => {}); }
  }
  return out;
}
// 音声ファイルと同じ名前の .txt（セリフ）を読む。UTF-8 でなければ Shift_JIS とみなす。
function sidecarText(f) {
  const t = f.replace(/\.[^.\\/]+$/, '') + '.txt'; if (!fs.existsSync(t)) return null;
  const buf = fs.readFileSync(t);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\ufeff/, '').trim(); } catch { return new TextDecoder('shift_jis').decode(buf).trim(); }
}
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp' };
function imageData(f) { const m = MIME[path.extname(f).toLowerCase()]; if (!m) throw new Error('画像ファイルではありません'); return `data:${m};base64,` + fs.readFileSync(f).toString('base64'); }
function savePng(key, dataUrl) {
  const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl); if (!m) throw new Error('PNG ではありません');
  const f = path.join(dirOf('sprites'), String(key).replace(/[^\w-]/g, '_') + '.png'); fs.writeFileSync(f, Buffer.from(m[1], 'base64')); return f;
}

// ---------- 動く立ち絵（体・顔色・髪・口・目・眉・他 のパーツを重ねる形式） ----------
const PARTS = ['体', '顔色', '髪', '口', '目', '眉', '他'];
// ---------- キャラクター設定（アプリと台本づくりの Skill で共有する） ----------
const homeDir = () => path.join(__dirname, '..');
const profilesPath = () => path.join(homeDir(), 'characters', 'profiles.json');
function profiles() { try { return JSON.parse(fs.readFileSync(profilesPath(), 'utf8').replace(/^\ufeff/, '')); } catch { return { characters: {} }; } }
// ---------- 学習データ（書き出しのたびに、プロジェクトごとの最新版で上書きする） ----------
function saveTraining(kind, id, records) {
  const dir = path.join(homeDir(), 'training', String(kind).replace(/[^\w-]/g, '_')); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, String(id).replace(/[^\w-]/g, '_') + '.jsonl');
  fs.writeFileSync(f, records.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8'); return f;
}
function openPath(kind) {
  const p = kind === 'profiles' ? profilesPath() : kind === 'training' ? path.join(homeDir(), 'training') : kind === 'projects' ? path.join(homeDir(), 'projects') : null;
  if (!p) throw new Error('開けない場所です');
  if (kind !== 'profiles') fs.mkdirSync(p, { recursive: true });
  return shell.openPath(p);
}
const settingsPath = () => path.join(userDir(), 'settings.json');
const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); } catch { return {}; } };
const isCharDir = d => { try { return fs.statSync(path.join(d, '口')).isDirectory() || fs.statSync(path.join(d, '体')).isDirectory(); } catch { return false; } };
function charParts(dir) {
  if (!isCharDir(dir)) throw new Error('動く立ち絵の素材フォルダーではありません（体・口・目 などのフォルダーが必要です）');
  const out = {};
  for (const p of PARTS) { try { out[p] = fs.readdirSync(path.join(dir, p)).filter(f => /\.png$/i.test(f)).sort().map(f => path.join(dir, p, f)); } catch { out[p] = []; } }
  return out;
}
// 名前を含む素材フォルダーを、前回選んだ場所とアプリの隣の characters フォルダーから探す
function findCharFolder(name) {
  const roots = [readSettings().charLib, path.join(__dirname, '..', 'characters'), path.join(__dirname, 'characters')].filter(Boolean);
  const walk = (d, depth) => {
    let list; try { list = fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()); } catch { return null; }
    for (const e of list) { const p = path.join(d, e.name); if (isCharDir(p)) { if (e.name.includes(name)) return p; } else if (depth > 0) { const r = walk(p, depth - 1); if (r) return r; } }
    return null;
  };
  for (const r of roots) { const f = walk(r, 2); if (f) return f; }
  return null;
}
async function pickCharFolder() {
  const d = (await dialog.showOpenDialog(win, { title: '立ち絵の素材フォルダーを選ぶ（体・口・目 などが入ったフォルダー）', properties: ['openDirectory'] })).filePaths[0]; if (!d) return null;
  charParts(d); fs.writeFileSync(settingsPath(), JSON.stringify({ ...readSettings(), charLib: path.dirname(d) }, null, 1)); return d;
}

// ---------- 効果音（内蔵の合成音 ＋ アプリの隣の sounds フォルダーに置いた音声ファイル） ----------
const SE_BUILTIN = [
  ['ピコン', 'pikon', 0.35, '0.5*sin(2*PI*(880+440*gte(t,0.07))*t)*exp(-7*t)'],
  ['ドン', 'don', 0.5, '0.9*sin(2*PI*95*exp(-5*t)*t)*exp(-8*t)'],
  ['ガーン', 'gaan', 1.0, '0.45*sin(2*PI*(260-150*t)*t)*exp(-2.2*t)+0.3*sin(2*PI*(130-75*t)*t)*exp(-2.2*t)'],
  ['キラーン', 'kiran', 0.9, '0.35*sin(2*PI*2093*t)*exp(-6*t)+0.35*gte(t,0.09)*sin(2*PI*3136*t)*exp(-5*(t-0.09))'],
  ['びっくり', 'bikkuri', 0.35, '0.5*sin(2*PI*(500+1500*t)*t)*exp(-6*t)'],
  ['ブブー', 'bubu', 0.5, '0.28*sgn(sin(2*PI*120*t))*(lt(t,0.18)+gt(t,0.25))*lt(t,0.46)'],
  ['ピンポン', 'pinpon', 0.7, '0.45*sin(2*PI*(988-204*gte(t,0.2))*t)*exp(-4*(t-0.2*gte(t,0.2)))']
];
async function seList() {
  const dir = dirOf('se'); const out = [];
  for (const [name, file, dur, expr] of SE_BUILTIN) {
    const f = path.join(dir, file + '.wav');
    if (!fs.existsSync(f)) { try { await run(FF, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=${expr.split(',').join('\\,')}:s=44100:d=${dur}`, '-af', `afade=t=out:st=${(dur - 0.05).toFixed(2)}:d=0.05`, '-ac', '2', f]); } catch (e) { console.error(e.message); continue; } }
    out.push({ name, path: f, builtin: true });
  }
  for (const d of [path.join(__dirname, '..', 'sounds'), path.join(__dirname, 'sounds')]) {
    try { for (const f of fs.readdirSync(d)) if (/\.(wav|mp3|m4a|ogg|flac)$/i.test(f)) { const name = f.replace(/\.[^.]+$/, ''); if (!out.some(x => x.name === name)) out.push({ name, path: path.join(d, f), builtin: false }); } } catch {}
  }
  return out;
}

async function systemInfo() {
  const info = { ffmpeg: '', gpu: '', nvenc: false, whisper: whisperInstalled(), whisperModel: WHISPER_MODEL, modelBytes: modelSize(), llm: await llmStatus() };
  try { info.ffmpeg = (await run(FF, ['-version'])).stdout.split('\n')[0].replace(/ Copyright.*/, ''); } catch { info.ffmpeg = ''; }
  try { info.nvenc = /h264_nvenc/.test((await run(FF, ['-hide_banner', '-encoders'])).stdout); } catch {}
  try { info.gpu = (await run('nvidia-smi', ['--query-gpu=name,memory.total,utilization.gpu', '--format=csv,noheader'])).stdout.trim().split('\n')[0]; } catch {}
  return info;
}

// ---------- IPC ----------
const MEDIA_EXT = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mts', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'];
const H = {
  pickMedia: async () => (await dialog.showOpenDialog(win, { title: '素材を読み込む', properties: ['openFile', 'multiSelections'], filters: [{ name: '動画・音声・画像', extensions: MEDIA_EXT }] })).filePaths,
  probe: (_, f) => probe(f),
  thumb: (_, f, t, w) => thumb(f, t, w),
  waveform: (_, f) => waveform(f),
  silence: (_, f, o) => silence(f, o),
  loudness: (_, f) => loudness(f),
  makeProxy: (_, f, id) => makeProxy(f, id),
  exists: (_, f) => fs.existsSync(f),
  systemInfo: () => systemInfo(),
  comms: () => readComms(),
  pickSave: async (_, o) => (await dialog.showSaveDialog(win, o)).filePath || null,
  pickOpen: async (_, o) => (await dialog.showOpenDialog(win, { properties: ['openFile'], ...o })).filePaths[0] || null,
  writeText: (_, f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s, 'utf8'); return true; },
  readText: (_, f) => fs.readFileSync(f, 'utf8'),
  autosavePath: () => path.join(dirOf('autosave'), 'last.lvs'),
  export: (_, job) => runExport(job),
  cancelExport: () => { if (exportSig) { exportSig.cancelled = true; exportSig.kill?.(); } },
  reveal: (_, f) => shell.showItemInFolder(f),
  confirm: async (_, o) => (await dialog.showMessageBox(win, { type: 'question', buttons: o.buttons || ['OK', 'キャンセル'], defaultId: 0, cancelId: (o.buttons || [0, 0]).length - 1, message: o.message, detail: o.detail || '' })).response,
  installWhisper: async () => {
    logComms({ what: `音声認識モデル ${WHISPER_MODEL} のダウンロード`, to: 'huggingface.co', dir: '受信のみ（素材は送信されません）' });
    await asrCall('install', {});
    return whisperInstalled();
  },
  removeWhisper: () => { try { asr?.kill(); } catch {} fs.rmSync(modelDir(), { recursive: true, force: true }); return true; },
  transcribe: (_, f, o) => transcribe(f, o),
  llm: (_, o) => llm(o),
  setTitle: (_, t) => win?.setTitle(t),
  charParts: (_, d) => charParts(d),
  findCharFolder: (_, n) => findCharFolder(n),
  pickCharFolder: () => pickCharFolder(),
  seList: () => seList(),
  profiles: () => profiles(),
  saveTraining: (_, k, id, r) => saveTraining(k, id, r),
  openPath: (_, k) => openPath(k),
  projectsDir: () => path.join(homeDir(), 'projects'),
  pickScript: async () => (await dialog.showOpenDialog(win, { title: '台本ファイルを開く', defaultPath: path.join(homeDir(), 'projects'), properties: ['openFile'], filters: [{ name: '台本（テキスト・Markdown・YMM4用CSV）', extensions: ['txt', 'md', 'csv'] }] })).filePaths[0] || null,
  ttsStatus: () => ttsStatus(),
  tts: (_, items) => tts(items),
  sidecarText: (_, f) => sidecarText(f),
  imageData: (_, f) => imageData(f),
  savePng: (_, k, d) => savePng(k, d),
  pickAudio: async () => (await dialog.showOpenDialog(win, { title: '音声ファイルを読み込む', properties: ['openFile', 'multiSelections'], filters: [{ name: '音声', extensions: ['wav', 'mp3', 'm4a', 'ogg', 'flac'] }] })).filePaths
};

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 940, minWidth: 1100, minHeight: 700, backgroundColor: '#1c1d20', title: 'Local Video Studio',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  // このアプリの画面から外部サイトへは移動させない
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  if (process.env.LVS_DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' });
}

app.whenReady().then(() => {
  for (const [k, fn] of Object.entries(H)) ipcMain.handle(k, async (...a) => { try { return { v: await fn(...a) }; } catch (e) { return { e: e.message || String(e) }; } });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
