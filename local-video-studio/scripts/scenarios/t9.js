// Skill で作った台本ファイル → 読み込み → 生成（台本の演出指定・見出し・時刻指定） → CSV → 書き出しと学習データ → 実況映像からのセリフ
const path = require('path'), fs = require('fs');
module.exports = async ({ app, page, shot, media, out }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const home = path.resolve(__dirname, '..', '..', '..');
  const scriptFile = path.join(home, 'projects', '20261117-switch-kaisetsu', 'script.txt');
  await ev(async files => { const L = window.__lvs; await L.importPaths(files); L.refresh(); }, ['broll_01.mp4', 'broll_02.mp4'].map(f => path.join(media, f)));
  await page.waitForTimeout(1200);
  for (const n of ['broll_01.mp4', 'broll_02.mp4']) await page.locator('#left .lrow', { hasText: n }).first().dblclick();
  await ev(() => { window.__lvs.S.t = 0; window.__lvs.emit('seek'); });
  // 1. 台本ファイルを開く
  console.log('open', await ev(f => window.__lvs.openScriptFile(f), scriptFile));
  await page.waitForTimeout(1500);
  console.log('info', await page.locator('#left .psec span.mute').filter({ hasText: '行 ·' }).first().textContent());
  console.log('meta', JSON.stringify(await ev(() => ({ genre: window.__lvs.P().genre, hint: window.__lvs.P().dirHint, file: window.__lvs.P().scriptFile.split(/[\\/]/).pop() }))));
  await page.locator('#left .lrow', { hasText: '魔理沙' }).click(); await page.waitForTimeout(300);
  await shot('60-script-loaded');
  await page.locator('#left .lrow', { hasText: '魔理沙' }).click();
  // 2. 生成（AI演出も続けて走る）
  await page.locator('#left button', { hasText: '音声と字幕を生成' }).click();
  await page.waitForFunction(() => window.__lvs.P().clips.filter(c => c.charId && c.kind === 'audio').length >= 18, null, { timeout: 120000 });
  await page.waitForFunction(() => !window.__lvs.S.ui.dirBusy && window.__lvs.S.history.some(h => /AI：演出/.test(h.label)), null, { timeout: 120000 }).catch(() => console.log('no AI direction step'));
  await page.waitForTimeout(800);
  const names = await ev(() => Object.fromEntries(window.__lvs.P().chars.map(c => [c.id, c.name])));
  const L = await ev(() => window.__lvs.P().clips.filter(c => c.charId && c.kind === 'audio').sort((a, b) => a.start - b.start).map(c => [c.charId, +c.start.toFixed(1), c.emotion || '-', c.fx || '-', c.se || '-', c.scriptDir ? 'script' : c.aiDir ? 'ai' : '']));
  console.log('lines', JSON.stringify(L.map(x => (x[0] = names[x[0]], x))));
  console.log('markers', JSON.stringify(await ev(() => window.__lvs.P().markers.map(m => [+m.t.toFixed(1), m.note]))));
  console.log('history', JSON.stringify(await ev(() => window.__lvs.S.history.map(h => h.label).slice(-3))));
  // 3. YMM4用CSV
  const csv = path.join(out, 'ymm4-test.csv'); try { fs.unlinkSync(csv); } catch {}
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, csv);
  await page.locator('#left .phead button[aria-label="台本ファイルのメニュー"]').click(); await page.waitForTimeout(200); await shot('61-script-menu');
  await page.locator('.pop button, .pop .mi, .pop div', { hasText: 'YMM4用CSVで書き出す' }).first().click(); await page.waitForTimeout(500);
  const buf = fs.existsSync(csv) ? fs.readFileSync(csv) : null;
  console.log('csv', buf ? `bom=${buf[0] === 0xef && buf[1] === 0xbb} lines=${buf.toString('utf8').trim().split(/\r?\n/).length} first=${buf.toString('utf8').split(/\r?\n/)[0].slice(1, 40)}` : 'missing');
  // 4. CSV を読み込み直す
  console.log('csv reopen', await ev(f => window.__lvs.openScriptFile(f), csv), await ev(() => window.__lvs.P().script.split('\n')[0]));
  await ev(f => window.__lvs.openScriptFile(f), scriptFile);
  // 5. 書き出し → 学習データ
  const mp4 = path.join(out, 'skill-test.mp4'); try { fs.unlinkSync(mp4); } catch {}
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, mp4);
  await page.keyboard.press('Control+e'); await page.waitForTimeout(700);
  await page.locator('.modal button', { hasText: '書き出す' }).click();
  await page.waitForFunction(() => /完了|失敗/.test(document.querySelector('.modal h2')?.textContent || ''), null, { timeout: 180000 });
  console.log('export', await page.locator('.modal h2').textContent(), fs.existsSync(mp4) ? fs.statSync(mp4).size : 'missing');
  await page.waitForTimeout(800);
  const id = await ev(() => window.__lvs.P().id);
  for (const k of ['direction', 'script']) { const f = path.join(home, 'training', k, id + '.jsonl'); console.log('training', k, fs.existsSync(f) ? JSON.stringify(JSON.parse(fs.readFileSync(f, 'utf8').trim()).messages.map(m => m.role + ':' + m.content.length)) : 'missing'); }
  await page.keyboard.press('Escape'); await page.locator('.modal button', { hasText: '閉じる' }).click().catch(() => {});
  // 6. 実況映像からセリフ
  await ev(() => { const L = window.__lvs; const c = L.P().clips.find(c => c.track === 'V1' && c.kind === 'video'); L.S.sel = new Set([c.id]); L.S.t = c.start; L.emit('seek'); L.refresh(); });
  await page.waitForTimeout(400);
  const before = await ev(() => window.__lvs.P().script.length); const t0 = Date.now();
  await page.locator('#left button', { hasText: '選んだ映像から実況セリフを作る' }).click();
  await page.waitForTimeout(1500); await shot('62-video-busy');
  await page.waitForFunction(() => !window.__lvs.S.ui.vidBusy, null, { timeout: 240000 });
  await page.waitForTimeout(600);
  const added = await ev(n => window.__lvs.P().script.slice(n), before);
  console.log('video took', ((Date.now() - t0) / 1000).toFixed(1) + 's');
  console.log('video added:\n' + added);
  console.log('selected', await ev(() => { const ta = document.querySelector('#left textarea[aria-label="台本"]'); return ta ? [ta.selectionStart, ta.selectionEnd, ta.value.length] : null; }));
  await shot('63-video-lines');
};
