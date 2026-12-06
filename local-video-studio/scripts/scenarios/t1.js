const path = require('path');
const FILES = ['interview_A.mp4', 'interview_B.mp4', 'broll_01.mp4', 'broll_02.mp4', 'BGM_ambient_loop.wav', 'outro_card.png'];
module.exports = async ({ page, shot, media }) => {
  await shot('01-empty');
  const n = await page.evaluate(async files => { const L = window.__lvs; const a = await L.importPaths(files); L.refresh(); return a.length; }, FILES.map(f => path.join(media, f)));
  console.log('imported', n);
  await page.waitForTimeout(3000);
  await shot('02-imported');
  for (const name of ['interview_A.mp4', 'interview_B.mp4', 'outro_card.png', 'BGM_ambient_loop.wav']) await page.locator('#left .lrow', { hasText: name }).first().dblclick();
  await page.keyboard.press('Shift+Z');
  await page.waitForTimeout(800);
  console.log(JSON.stringify(await page.evaluate(() => window.__lvs.P().clips.map(c => [c.track, c.kind, +c.start.toFixed(2), +c.dur.toFixed(2)]))));
  await page.evaluate(() => { window.__lvs.S.t = 12; window.__lvs.emit('seek'); });
  await page.waitForTimeout(1200);
  await shot('03-timeline');
  console.log('sys', JSON.stringify(await page.evaluate(() => window.__lvs.S.sys)));
};
module.exports.FILES = FILES;
