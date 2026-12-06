// ゆっくり実況：台本 → 音声・字幕・立ち絵 → 書き出し
const path = require('path'), fs = require('fs');
module.exports = async ({ app, page, shot, media, out }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  await ev(async files => { const L = window.__lvs; await L.importPaths(files); L.refresh(); }, [path.join(media, 'broll_01.mp4'), path.join(media, 'broll_02.mp4')]);
  await page.waitForTimeout(1500);
  for (const name of ['broll_01.mp4', 'broll_02.mp4']) await page.locator('#left .lrow', { hasText: name }).first().dblclick();
  await ev(() => { window.__lvs.S.t = 0; window.__lvs.emit('seek'); });
  await page.locator('#rail button', { hasText: '台本' }).click(); await page.waitForTimeout(1500);
  await shot('30-script-empty');
  await page.locator('#left textarea[aria-label="台本"]').fill('霊夢：ゆっくり霊夢です。\n魔理沙：ゆっくり魔理沙だぜ。\n# これはコメント\n霊夢：今日は新しく買ったキーボードを、じっくりレビューしていくよ。打鍵感がとても気になるね。\n魔理沙「さっそく開けてみるんだぜ」\nうp主：よろしくお願いします。');
  await page.waitForTimeout(200);
  console.log('info:', await page.locator('#left .psec span.mute').last().textContent());
  await page.locator('#left button', { hasText: '音声と字幕を生成' }).click();
  await page.waitForFunction(() => window.__lvs.P().clips.some(c => c.charId), null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  console.log('tts', JSON.stringify(await ev(() => window.__lvs.S.tts)));
  console.log('chars', JSON.stringify(await ev(() => window.__lvs.P().chars.map(c => [c.name, c.outline, c.pitch, c.side]))));
  console.log('tracks', JSON.stringify(await ev(() => window.__lvs.P().tracks.map(t => t.id))));
  console.log('clips', JSON.stringify(await ev(() => window.__lvs.P().clips.filter(c => c.charId).map(c => [c.track, c.kind, +c.start.toFixed(2), +c.dur.toFixed(2), c.charId, (c.text || '').replace(/\n/g, '/')]))));
  console.log('waves', JSON.stringify(await ev(() => window.__lvs.P().media.filter(m => m.voice).map(m => [+m.duration.toFixed(2), m.wave ? m.wave.peaks.length : null]))));
  console.log('history', JSON.stringify(await ev(() => window.__lvs.S.history.map(h => h.label))));
  await page.keyboard.press('Shift+Z'); await page.waitForTimeout(300);
  for (const [t, n] of [[0.6, 'a'], [4.2, 'b'], [6.0, 'c']]) { await ev(t => { window.__lvs.S.t = t; window.__lvs.emit('seek'); }, t); await page.waitForTimeout(500); await shot('31-yukkuri-' + n); }
  console.log('states', JSON.stringify(await ev(() => [...document.querySelectorAll('.stage .charwrap')].map(w => [w.style.left, w.style.height, [...w.querySelectorAll('img')].map(i => i.style.visibility[0]).join('')]))));
  // キャラクター設定を開く
  await page.locator('#left .lrow', { hasText: '魔理沙' }).click(); await page.waitForTimeout(300); await shot('32-char-editor');
  // 再生
  await ev(() => { window.__lvs.S.t = 0; window.__lvs.emit('seek'); }); await page.keyboard.press('Space'); await page.waitForTimeout(2000);
  console.log('playing', JSON.stringify(await ev(() => ({ t: window.__lvs.S.t, playing: window.__lvs.S.playing })))); await page.keyboard.press('Space');
  // 取り消し・やり直し
  await page.keyboard.press('Control+z'); await page.waitForTimeout(300);
  console.log('after undo', await ev(() => window.__lvs.P().clips.filter(c => c.charId).length));
  await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(300);
  console.log('after redo', await ev(() => window.__lvs.P().clips.filter(c => c.charId).length));
  // 書き出し
  const outFile = path.join(out, 'yukkuri-test.mp4'); try { fs.unlinkSync(outFile); } catch {}
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, outFile);
  await page.keyboard.press('Control+e'); await page.waitForTimeout(700);
  await page.locator('.modal button', { hasText: '書き出す' }).click();
  await page.waitForFunction(() => /完了|失敗/.test(document.querySelector('.modal h2')?.textContent || ''), null, { timeout: 120000 });
  console.log('export result:', await page.locator('.modal h2').textContent(), '|', (await page.locator('.modal .mb').textContent()).slice(0, 900));
  console.log('file', fs.existsSync(outFile) ? fs.statSync(outFile).size : 'missing');
};
