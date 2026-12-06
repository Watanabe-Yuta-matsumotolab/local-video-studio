// D3 完全AI制作
const path = require('path');
const { FILES } = require('./t1.js');
module.exports = async ({ page, shot, media }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  await ev(async files => { const L = window.__lvs; await L.importPaths(files); L.refresh(); }, FILES.map(f => path.join(media, f)));
  await page.waitForTimeout(2500);
  await page.locator('.modeseg button', { hasText: '完全AI' }).click(); await page.waitForTimeout(300);
  await page.locator('#left textarea').fill('1分の製品紹介動画。前半は機能の説明、後半は操作の流れ。落ち着いたトーンで。');
  await page.locator('#left select[aria-label="目標の長さ"]').selectOption('60');
  await shot('20-d3-ready');
  await page.locator('#left button', { hasText: 'AIに制作を任せる' }).click();
  let shots = 0; const t0 = Date.now();
  while (Date.now() - t0 < 240000) {
    await page.waitForTimeout(400);
    const st = await ev(() => { const f = window.__lvs.S.full; return { run: f.running, step: f.step, confirm: f.confirm && f.confirm.text, acts: f.confirm && f.confirm.actions.map(a => a[0]), band: !!f.band }; });
    if (st.band && shots === 0) { await shot('21-d3-editing'); shots++; }
    if (st.confirm) {
      console.log('CONFIRM:', st.confirm, st.acts.join(' / '));
      if (/制作が終わりました/.test(st.confirm)) { await shot('22-d3-review'); break; }
      if (shots < 5) { await shot('21b-d3-confirm-' + shots); }
      await page.locator('#right .needyou button').first().click();
    }
    if (!st.run && !st.confirm) break;
  }
  console.log('steps', JSON.stringify(await ev(() => window.__lvs.S.full.steps.map(s => [s.t, s.s, s.meta]))));
  console.log('scenes', JSON.stringify(await ev(() => window.__lvs.P().scenes.map(s => [s.title, +s.start.toFixed(1), +s.dur.toFixed(1), s.status, s.reason]))));
  console.log('log', JSON.stringify(await ev(() => window.__lvs.S.full.log.map(l => l.t + ' :: ' + l.why)), null, 1));
  console.log('clips', JSON.stringify(await ev(() => window.__lvs.P().clips.map(c => [c.track, c.kind, +c.start.toFixed(1), +c.dur.toFixed(1), c.gain || 0]))));
  await page.locator('#right .needyou button', { hasText: '人間主導' }).click(); await page.waitForTimeout(600);
  await shot('23-d3-human');
};
