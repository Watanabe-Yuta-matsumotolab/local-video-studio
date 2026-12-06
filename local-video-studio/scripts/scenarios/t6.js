// ゆっくり実況：自前の立ち絵画像、作成済み音声ファイル（＋同名の .txt）の読み込み、保存と再読み込み
const path = require('path'), fs = require('fs');
module.exports = async ({ app, page, shot, media, out }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const dir = path.join(out, 'yk'); // 事前に用意したテスト用ファイル
  await ev(async files => { const L = window.__lvs; await L.importPaths(files); L.refresh(); }, [path.join(media, 'broll_01.mp4')]);
  await page.waitForTimeout(1200);
  await page.locator('#left .lrow', { hasText: 'broll_01.mp4' }).first().dblclick();
  await ev(() => { window.__lvs.S.t = 0; window.__lvs.emit('seek'); });
  await page.locator('#rail button', { hasText: '台本' }).click(); await page.waitForTimeout(1200);
  // 立ち絵：ダイアログを差し替えて3枚指定
  await page.locator('#left .lrow', { hasText: '霊夢' }).click();
  for (const [label, file] of [['口閉じ', 'closed.png'], ['口開け', 'open.png'], ['まばたき', 'blink.png']]) {
    await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, path.join(dir, file));
    await page.locator('#left button.chip', { hasText: label }).click(); await page.waitForTimeout(250);
  }
  // 作成済みの音声ファイルを並べる
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }); }, ['002_魔理沙.wav', '001_霊夢.wav', '003.wav'].map(f => path.join(dir, f)));
  await page.locator('#left button', { hasText: '作成済みの音声ファイルを並べる' }).click();
  await page.waitForFunction(() => window.__lvs.P().clips.some(c => c.charId), null, { timeout: 30000 });
  await page.waitForTimeout(2000);
  const names = await ev(() => Object.fromEntries(window.__lvs.P().chars.map(c => [c.id, c.name])));
  console.log('clips', JSON.stringify((await ev(() => window.__lvs.P().clips.filter(c => c.charId).map(c => [c.track, +c.start.toFixed(2), +c.dur.toFixed(2), c.charId, c.text || '']))).map(c => (c[3] = names[c[3]], c))));
  await page.keyboard.press('Shift+Z');
  for (const t of [0.5, 0.9]) { await ev(t => { window.__lvs.S.t = t; window.__lvs.emit('seek'); }, t); await page.waitForTimeout(400); console.log('state', t, JSON.stringify(await ev(() => [...document.querySelectorAll('.stage .charwrap')].map(w => [w.style.left, w.style.aspectRatio, [...w.querySelectorAll('img')].map(i => i.style.visibility[0]).join('')])))); }
  await shot('33-own-images');
  // 字幕の色を変える（既存の字幕にも反映される）
  await ev(() => { const L = window.__lvs; const ch = L.P().chars[0]; ch.outline = '#1565c0'; });
  // 保存 → 新規 → 読み込み
  const proj = path.join(out, 'yk-test.lvs'); try { fs.unlinkSync(proj); } catch {}
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, proj);
  await ev(() => window.__lvs.run('saveAs')); await page.waitForTimeout(800);
  console.log('saved', fs.existsSync(proj) ? fs.statSync(proj).size : 'missing');
  await ev(() => window.__lvs.run('new')); await page.waitForTimeout(500);
  console.log('after new', await ev(() => [window.__lvs.P().clips.length, (window.__lvs.P().chars || []).length]));
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, proj);
  await page.keyboard.press('Control+o'); await page.waitForTimeout(2500);
  console.log('after open', JSON.stringify(await ev(() => ({ clips: window.__lvs.P().clips.length, voiced: window.__lvs.P().clips.filter(c => c.charId).length, chars: window.__lvs.P().chars.map(c => [c.name, !!c.img.closed]), tracks: window.__lvs.P().tracks.map(t => t.id), wrap: document.querySelectorAll('.stage .charwrap').length }))));
  await shot('34-reopened');
};
