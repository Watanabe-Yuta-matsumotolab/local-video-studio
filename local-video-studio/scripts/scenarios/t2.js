// D1 通常編集 → D2 無音検出 → D4 レビュー → 適用 → 書き出し
const path = require('path'), fs = require('fs');
const { FILES } = require('./t1.js');
module.exports = async ({ app, page, shot, media, out }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const clips = () => ev(() => window.__lvs.P().clips.map(c => [c.track, c.kind, +c.start.toFixed(2), +c.dur.toFixed(2), c.ai ? 'ai' : '']));
  await ev(async files => { const L = window.__lvs; await L.importPaths(files); L.refresh(); }, FILES.map(f => path.join(media, f)));
  await page.waitForTimeout(2500);
  for (const name of ['interview_A.mp4', 'interview_B.mp4', 'BGM_ambient_loop.wav']) await page.locator('#left .lrow', { hasText: name }).first().dblclick();
  await page.keyboard.press('Shift+Z'); await page.waitForTimeout(500);

  // 分割・取り消し
  await ev(() => { window.__lvs.S.sel = new Set(); window.__lvs.S.t = 10; window.__lvs.emit('seek'); });
  await page.keyboard.press('Control+b'); await page.waitForTimeout(200);
  console.log('after split', (await clips()).length);
  await page.keyboard.press('Control+z'); await page.waitForTimeout(200);
  console.log('after undo', (await clips()).length);

  // BGMをロック、テロップと字幕を追加
  await page.locator('.throw', { hasText: 'A2' }).getByLabel('A2 ロック').click();
  await page.locator('#rail button', { hasText: '文字' }).click();
  await ev(() => { window.__lvs.S.t = 1; window.__lvs.emit('seek'); });
  await page.locator('#left button', { hasText: '名前テロップ' }).click();
  await ev(() => { window.__lvs.S.t = 14; window.__lvs.emit('seek'); });
  await page.locator('#left button', { hasText: '＋ 追加' }).click();
  await page.waitForTimeout(400);
  // プレビュー上で字幕を直接編集
  const sub = page.locator('.stage .tclip.sel');
  await sub.dblclick(); await page.keyboard.type('ローカルAIなら、素材は外に出ません'); await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(300);
  await page.locator('.stage .tclip').first().click();
  await shot('04-d1-subtitle');

  // ドラッグでトリム：interview_B の末尾を左へ 60px
  const b = page.locator('.lane[data-track="V1"] .clip').nth(1); const bb = await b.boundingBox();
  console.log('bb', JSON.stringify(bb), await ev(() => window.__lvs.S.pps)); await page.mouse.move(bb.x + bb.width - 2, bb.y + bb.height / 2); await page.mouse.down(); for (let i = 1; i <= 6; i++) { await page.mouse.move(bb.x + bb.width - 2 - i * 10, bb.y + bb.height / 2); console.log(' step', i, JSON.stringify((await clips()).filter(c => c[0] === 'V1')), await ev(() => [window.__lvs.S.pps, window.__lvs.S.tool, [...window.__lvs.S.sel].length])); } await page.mouse.up();
  await page.waitForTimeout(200);
  console.log('after trim', JSON.stringify((await clips()).filter(c => c[0] === 'V1' || c[0] === 'A1')));

  // D2：interview_A を選んで無音検出
  await page.locator('#rail button', { hasText: '素材' }).click();
  await page.locator('.lane[data-track="V1"] .clip').first().click({ position: { x: 40, y: 20 } });
  await page.keyboard.press('Alt+s');
  await page.waitForFunction(() => window.__lvs.S.assist?.status === 'done', null, { timeout: 30000 });
  await page.waitForTimeout(500);
  console.log('cands', JSON.stringify(await ev(() => window.__lvs.S.assist.cands.map(c => [+c.a.toFixed(2), +c.b.toFixed(2), c.note]))));
  await shot('05-d2-assist');

  // D4：比較レビュー
  await page.keyboard.press('Alt+Enter'); await page.waitForTimeout(1800);
  await shot('06-d4-review');
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(600);
  // 2件目のチェックを外す
  await page.locator('#right .crow').nth(1).getByRole('checkbox').click();
  await page.locator('#right .seg3 button, #center .seg3 button', { hasText: 'スライダー' }).click(); await page.waitForTimeout(900);
  await shot('07-d4-slider');
  const before = await ev(() => window.__lvs.P().clips.reduce((m, c) => Math.max(m, c.start + c.dur), 0));
  await page.locator('#right button', { hasText: /選択した\d+件を適用/ }).click(); await page.waitForTimeout(600);
  const after = await ev(() => window.__lvs.P().clips.reduce((m, c) => Math.max(m, c.start + c.dur), 0));
  console.log('end before/after', before.toFixed(2), after.toFixed(2), 'history', JSON.stringify(await ev(() => window.__lvs.S.history.map(h => h.actor[0] + ':' + h.label))));
  console.log('after apply', JSON.stringify(await clips()));
  await page.keyboard.press('Shift+Z'); await page.waitForTimeout(300);
  await ev(() => { window.__lvs.S.t = 13.2; window.__lvs.emit('seek'); }); await page.waitForTimeout(800);
  await shot('08-after-apply');

  // 確認パネル
  await page.locator('#rail button', { hasText: '確認' }).click(); await page.locator('#left button', { hasText: 'チェックを実行' }).click(); await page.waitForTimeout(600);
  await shot('09-check');

  // 再生してみる
  await ev(() => { window.__lvs.S.t = 0; window.__lvs.emit('seek'); }); await page.keyboard.press('Space'); await page.waitForTimeout(2500);
  const st = await ev(() => ({ t: window.__lvs.S.t, playing: window.__lvs.S.playing, v: [...document.querySelectorAll('.stage video')].map(v => [+v.currentTime.toFixed(2), v.paused, v.readyState]) }));
  console.log('playback', JSON.stringify(st)); await page.keyboard.press('Space');

  // 書き出し（保存ダイアログは差し替え）
  const outFile = path.join(out, 'export-test.mp4'); try { fs.unlinkSync(outFile); } catch {}
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, outFile);
  await page.keyboard.press('Control+e'); await page.waitForTimeout(700); await shot('10-export-dialog');
  await page.locator('.modal button', { hasText: '書き出す' }).click();
  await page.waitForFunction(() => /完了|失敗/.test(document.querySelector('.modal h2')?.textContent || ''), null, { timeout: 120000 });
  console.log('export result:', await page.locator('.modal h2').textContent(), '|', (await page.locator('.modal .mb').textContent()).slice(0, 600));
  await shot('11-export-done');
  console.log('file', fs.existsSync(outFile) ? fs.statSync(outFile).size : 'missing');
};
