// 指定した区間を細かい間隔で抜き出して一覧画像にする
// 使い方: node range.js <動画> <出力jpg> <開始秒> <終了秒> <間隔秒> [横幅] [列数]
const { spawn } = require('child_process'); const fs = require('fs'), path = require('path'), os = require('os');
const [file, out, a, b, st, w, colsS] = process.argv.slice(2);
const A = Number(a), B = Number(b), S = Number(st), W = Number(w || 480), C = Number(colsS || 6);
const run = args => new Promise(r => spawn('ffmpeg', args, { windowsHide: true }).on('close', r));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rng-')); const times = []; for (let t = A; t <= B; t += S) times.push(t);
  let i = 0; const worker = async () => { while (i < times.length) { const k = i++; await run(['-v', 'error', '-y', '-ss', String(times[k]), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:-2`, '-q:v', '3', path.join(dir, String(k).padStart(3, '0') + '.jpg')]); } };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const rows = Math.ceil(times.length / C);
  await run(['-v', 'error', '-y', '-framerate', '1', '-i', path.join(dir, '%03d.jpg'), '-vf', `tile=${C}x${rows}:padding=3`, '-frames:v', '1', out]);
  const f = t => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
  console.log(times.map((t, k) => `${k}:${f(t)}`).join(' '));
  fs.rmSync(dir, { recursive: true, force: true });
})();
