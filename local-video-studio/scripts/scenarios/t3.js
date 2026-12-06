// ドラッグ編集の検証
const path = require('path');
const { FILES } = require('./t1.js');
module.exports = async ({ page, shot, media }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const v1 = () => ev(() => JSON.stringify(window.__lvs.P().clips.filter(c => c.track === 'V1' || c.track === 'A1').map(c => [c.track, +c.start.toFixed(2), +c.dur.toFixed(2), +c.in.toFixed(2)])));
  await ev(async files => { const L = window.__lvs; await L.importPaths(files); L.refresh(); }, FILES.map(f => path.join(media, f)));
  await page.waitForTimeout(1500);
  for (const name of ['interview_A.mp4', 'interview_B.mp4']) await page.locator('#left .lrow', { hasText: name }).first().dblclick();
  await page.keyboard.press('Shift+Z'); await page.waitForTimeout(400);
  await ev(() => { window.__lvs.S.t = 14; window.__lvs.emit('seek'); });
  await page.locator('#rail button', { hasText: '文字' }).click();
  await page.locator('#left button', { hasText: '＋ 追加' }).click(); await page.waitForTimeout(300);
  await page.locator('.stage .tclip').first().click(); await page.waitForTimeout(300);
  console.log('pps', await ev(() => window.__lvs.S.pps), await v1());
  const b = page.locator('.lane[data-track="V1"] .clip').nth(1); let bb = await b.boundingBox(); const y = bb.y + bb.height / 2;
  // 末尾を左へ 60px
  await page.mouse.move(bb.x + bb.width - 2, y); await page.mouse.down();
  for (let i = 1; i <= 6; i++) { await page.mouse.move(bb.x + bb.width - 2 - i * 10, y); console.log(' step', i, await v1(), await ev(() => window.__lvs.S.pps)); }
  console.log('during trimR', await v1()); await page.mouse.up(); await page.waitForTimeout(150);
  console.log('trimR', await v1());
  // 先頭を右へ 40px
  bb = await page.locator('.lane[data-track="V1"] .clip').nth(1).boundingBox();
  await page.mouse.move(bb.x + 2, y); await page.mouse.down(); for (let i = 1; i <= 4; i++) await page.mouse.move(bb.x + 2 + i * 10, y); await page.mouse.up(); await page.waitForTimeout(150);
  console.log('trimL', await v1());
  // 移動：右へ 80px
  bb = await page.locator('.lane[data-track="V1"] .clip').nth(1).boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, y); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(bb.x + bb.width / 2 + i * 10, y); await page.mouse.up(); await page.waitForTimeout(150);
  console.log('move', await v1());
  // リップルツールで A の末尾を左へ 50px
  await page.keyboard.press('r'); await page.waitForTimeout(300); bb = await page.locator('.lane[data-track="V1"] .clip').nth(0).boundingBox();
  await page.mouse.move(bb.x + bb.width - 2, y); await page.mouse.down(); for (let i = 1; i <= 5; i++) await page.mouse.move(bb.x + bb.width - 2 - i * 10, y); await page.mouse.up(); await page.waitForTimeout(150);
  console.log('rippleR', await v1());
  // 分割ツール
  await page.keyboard.press('b'); await page.waitForTimeout(300); bb = await page.locator('.lane[data-track="V1"] .clip').nth(0).boundingBox(); await page.mouse.click(bb.x + 100, y); await page.waitForTimeout(150);
  console.log('blade', await v1());
  await page.keyboard.press('v');
  // V2へ素材をドラッグ＆ドロップ
  await page.locator('#left .lrow', { hasText: 'broll_01.mp4' }).dragTo(page.locator('.lane[data-track="V2"]'), { targetPosition: { x: 200, y: 10 } }); await page.waitForTimeout(300);
  console.log('drop', await ev(() => JSON.stringify(window.__lvs.P().clips.filter(c => c.track === 'V2').map(c => [c.track, +c.start.toFixed(2), +c.dur.toFixed(2)]))));
  await page.locator('.lane[data-track="V2"] .clip').first().click(); await page.locator('#rail button', { hasText: '調整' }).click(); await page.waitForTimeout(200);
  await shot('12-edit');
  console.log('history', await ev(() => JSON.stringify(window.__lvs.S.history.map(h => h.label))));
};
