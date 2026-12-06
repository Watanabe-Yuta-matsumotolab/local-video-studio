// ゆっくり実況の制作：台本ファイル（と同じフォルダーの cuts.json）を開くだけで録画が並ぶ → 音声・字幕・立ち絵・演出 → 保存と書き出し
// 使い方: LVS_PROJECT=<projects 内のフォルダー名> LVS_OUT=<書き出し名> node scripts/drive.js <出力> scripts/scenarios/t10.js
const path = require('path'), fs = require('fs');
module.exports = async ({ app, page, shot }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const home = path.resolve(__dirname, '..', '..', '..');
  const dir = path.join(home, 'projects', process.env.LVS_PROJECT || '20261118-mc-part1');
  const name = process.env.LVS_OUT || 'part1';
  await ev(() => window.__lvs.run('new')); await page.waitForTimeout(500);
  await ev(n => { window.__lvs.P().name = n; }, name);
  console.log('open', await ev(f => window.__lvs.openScriptFile(f), path.join(dir, 'script.txt')));
  await page.waitForFunction(() => window.__lvs.P().media[0]?.wave, null, { timeout: 300000 });
  const expect = await ev(() => window.__lvs.P().script.split('\n').filter(l => l.trim().startsWith('@')).length);
  console.log('cuts', JSON.stringify(await ev(() => ({ v1: window.__lvs.P().clips.filter(c => c.track === 'V1').length, end: Math.max(...window.__lvs.P().clips.map(c => c.start + c.dur)) }))), 'lines', expect);
  await ev(() => { window.__lvs.S.t = 0; window.__lvs.emit('seek'); });
  const t0 = Date.now();
  await page.locator('#left button', { hasText: '音声と字幕を生成' }).click();
  await page.waitForFunction(n => window.__lvs.P().clips.filter(c => c.charId && c.kind === 'audio').length >= n, expect, { timeout: 300000 });
  await page.waitForFunction(() => !window.__lvs.S.ui.dirBusy && !window.__lvs.S.ui.ttsBusy && window.__lvs.S.history.some(h => /AI：演出/.test(h.label)), null, { timeout: 300000 }).catch(() => console.log('no AI direction'));
  console.log('generated', ((Date.now() - t0) / 1000).toFixed(0) + 's', JSON.stringify(await ev(() => window.__lvs.S.history.map(h => h.label).slice(-3))));
  console.log('end', await ev(() => Math.max(...window.__lvs.P().clips.map(c => c.start + c.dur)).toFixed(1)));
  await ev(() => { window.__lvs.S.t = 100; window.__lvs.emit('seek'); }); await page.waitForTimeout(1500); await shot('70-' + name);
  const lvs = path.join(dir, name + '.lvs');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, lvs);
  await ev(() => window.__lvs.run('saveAs')); await page.waitForTimeout(1500);
  console.log('saved', fs.existsSync(lvs) ? fs.statSync(lvs).size : 'missing');
  const mp4 = path.join(dir, name + '.mp4'); try { fs.unlinkSync(mp4); } catch {}
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, mp4);
  await page.keyboard.press('Control+e'); await page.waitForTimeout(800);
  await page.locator('.modal button', { hasText: '書き出す' }).click();
  await page.waitForFunction(() => /完了|失敗/.test(document.querySelector('.modal h2')?.textContent || ''), null, { timeout: 1800000 });
  console.log('export', await page.locator('.modal h2').textContent(), (await page.locator('.modal .mb').textContent()).slice(-200), fs.existsSync(mp4) ? fs.statSync(mp4).size : 'missing');
};
