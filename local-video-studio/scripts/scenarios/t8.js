// 映像の重ね合わせ（ワイプ）と、整理したパネル・ツールの確認
const path = require('path'), fs = require('fs');
module.exports = async ({ app, page, shot, media, out }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  await ev(async files => { const L = window.__lvs; await L.importPaths(files); L.refresh(); }, ['interview_A.mp4', 'broll_01.mp4'].map(f => path.join(media, f)));
  await page.waitForTimeout(1500);
  await page.locator('#left .lrow', { hasText: 'interview_A.mp4' }).first().dblclick();
  // broll_01 を V2 の 2秒へ置く
  await ev(() => { const L = window.__lvs; L.S.t = 2; L.emit('seek'); });
  await page.locator('#left .lrow', { hasText: 'broll_01.mp4' }).dragTo(page.locator('.lane[data-track="V2"]'), { targetPosition: { x: 60, y: 10 } }); await page.waitForTimeout(500);
  console.log('V2', JSON.stringify(await ev(() => window.__lvs.P().clips.filter(c => c.track === 'V2').map(c => [c.kind, +c.start.toFixed(2), +c.dur.toFixed(2), c.xf]))));
  await page.keyboard.press('Shift+Z');
  const v2 = page.locator('.lane[data-track="V2"] .clip').first(); await v2.click({ position: { x: 20, y: 10 } });
  await ev(() => { const L = window.__lvs; const c = L.P().clips.find(c => c.track === 'V2'); L.S.t = c.start + 1; L.emit('seek'); });
  console.log('rail', JSON.stringify(await page.locator('#rail button').allTextContents()));
  console.log('tools', JSON.stringify(await page.locator('.tlbar .tool').allTextContents()));
  await page.locator('#rail button', { hasText: '調整' }).click(); await page.waitForTimeout(400);
  await shot('50-adjust-full');
  await page.locator('#left button.chip', { hasText: '右下' }).click(); await page.waitForTimeout(500);
  console.log('wipe', JSON.stringify(await ev(() => window.__lvs.P().clips.find(c => c.track === 'V2').xf)), await ev(() => [...document.querySelectorAll('.stage video')].map(v => v.style.transform)));
  await shot('51-wipe');
  // プレビュー上でドラッグして左上へ
  const st = await page.locator('.stage').boundingBox();
  const sx = st.x + st.width * 0.82, sy = st.y + st.height * 0.82;
  await page.mouse.move(sx, sy); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(sx - st.width * 0.07 * i, sy - st.height * 0.07 * i); await page.mouse.up(); await page.waitForTimeout(400);
  console.log('dragged', JSON.stringify(await ev(() => window.__lvs.P().clips.find(c => c.track === 'V2').xf)), JSON.stringify(await ev(() => window.__lvs.S.history.map(h => h.label).slice(-3))));
  await shot('52-wipe-moved');
  // その他ツール
  await page.locator('.tlbar .tool', { hasText: 'その他' }).click(); await page.waitForTimeout(200); await shot('53-more-tools'); await page.keyboard.press('Escape'); await page.mouse.click(st.x + 5, st.y - 20);
  await page.locator('#rail button', { hasText: '文字' }).click(); await page.waitForTimeout(300); await shot('54-words');
  // 書き出し
  const f = path.join(out, 'wipe-test.mp4'); try { fs.unlinkSync(f); } catch {}
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, f);
  await page.keyboard.press('Control+e'); await page.waitForTimeout(700);
  await page.locator('.modal button', { hasText: '書き出す' }).click();
  await page.waitForFunction(() => /完了|失敗/.test(document.querySelector('.modal h2')?.textContent || ''), null, { timeout: 180000 });
  console.log('export', await page.locator('.modal h2').textContent(), (await page.locator('.modal .mb').textContent()).slice(-400), fs.existsSync(f) ? fs.statSync(f).size : 'missing');
};
