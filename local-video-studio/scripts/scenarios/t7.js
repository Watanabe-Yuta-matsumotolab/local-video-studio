// ゆっくり実況：AI演出（表情・動き・効果音）、手での修正と学習、立ち絵なし、書き出し
const path = require('path'), fs = require('fs');
module.exports = async ({ app, page, shot, media, out }) => {
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const lines = () => ev(() => { const L = window.__lvs, P = L.P(); const nm = Object.fromEntries(P.chars.map(c => [c.id, c.name])); return P.clips.filter(c => c.charId && c.kind === 'audio').sort((a, b) => a.start - b.start).map(c => [nm[c.charId], +c.start.toFixed(2), c.emotion || '-', c.fx || '-', c.se || '-', c.aiDir ? 'ai' : '']); });
  await ev(() => { try { localStorage.removeItem('lvs.directionExamples'); } catch {} });
  await ev(async files => { const L = window.__lvs; await L.importPaths(files); L.refresh(); }, [path.join(media, 'broll_01.mp4'), path.join(media, 'broll_02.mp4')]);
  await page.waitForTimeout(1200);
  for (const name of ['broll_01.mp4', 'broll_02.mp4']) await page.locator('#left .lrow', { hasText: name }).first().dblclick();
  await ev(() => { window.__lvs.S.t = 0; window.__lvs.emit('seek'); });
  await page.locator('#rail button', { hasText: '台本' }).click(); await page.waitForTimeout(1500);
  await page.locator('#left textarea[aria-label="台本"]').fill('霊夢：ゆっくり霊夢です。\n魔理沙：ゆっくり魔理沙だぜ。\n霊夢：今日は新しく買ったキーボードをレビューしていくよ。\n魔理沙：えっ、これ3万円もするのか！？\n霊夢：高いけど、打鍵感は最高なんだよね。やったー！\n魔理沙：うう、私の財布では無理だぜ…\n霊夢：ちょっと、勝手に触らないでよ！\n魔理沙：すまんすまん。\n霊夢：ふふん、私が選んだだけあるでしょ。\n魔理沙：そうだな、その通りだぜ。');
  await page.locator('#left button', { hasText: '音声と字幕を生成' }).click();
  await page.waitForFunction(() => window.__lvs.P().clips.filter(c => c.charId && c.kind === 'audio').length >= 10, null, { timeout: 120000 });
  await page.waitForTimeout(3000);
  console.log('folders', JSON.stringify(await ev(() => window.__lvs.P().chars.map(c => [c.name, (c.folder || '').split(/[\\/]/).pop()]))));
  console.log('se list', JSON.stringify(await ev(() => window.__lvs.S.ui.seList.map(s => s.name))));
  await page.keyboard.press('Shift+Z');
  await shot('40-before-ai');
  // AI演出
  const t0 = Date.now();
  await page.locator('#left button', { hasText: 'AIで演出を付ける' }).click();
  await page.waitForFunction(() => window.__lvs.S.history.some(h => h.label.startsWith('AI：演出')), null, { timeout: 180000 });
  await page.waitForTimeout(1500);
  console.log('ai took', ((Date.now() - t0) / 1000).toFixed(1) + 's', await ev(() => window.__lvs.S.history.at(-1).label + ' / ' + window.__lvs.S.history.at(-1).actor));
  const L1 = await lines(); console.log('lines', JSON.stringify(L1));
  console.log('se clips', JSON.stringify(await ev(() => window.__lvs.P().clips.filter(c => c.seFor).map(c => [c.track, +c.start.toFixed(2), +c.dur.toFixed(2), c.gain]))));
  // 表情つきの行と、動きの途中を撮る
  const emoLine = L1.find(l => l[2] !== 'normal' && l[2] !== '-'); const fxLine = L1.find(l => l[3] !== 'none' && l[3] !== '-');
  if (emoLine) { await ev(t => { window.__lvs.S.t = t; window.__lvs.emit('seek'); }, emoLine[1] + 0.9); await page.waitForTimeout(600); await shot('41-emotion'); }
  if (fxLine) { await ev(t => { window.__lvs.S.t = t; window.__lvs.emit('seek'); }, fxLine[1] + 0.12); await page.waitForTimeout(400); console.log('fx', fxLine[3], JSON.stringify(await ev(() => [...document.querySelectorAll('.stage .charwrap')].map(w => w.style.transform)))); await shot('42-fx'); }
  // 手で直す：3行目を選び、動きを「くるくる回転」、効果音を「キラーン」に
  await ev(() => { const L = window.__lvs, v = L.P().clips.filter(c => c.charId && c.kind === 'audio').sort((a, b) => a.start - b.start)[2]; L.S.sel = new Set([v.id]); L.S.t = v.start + 0.2; L.emit('seek'); L.refresh(); });
  await page.waitForTimeout(400);
  await page.locator('#left select[aria-label="動き"]').selectOption('spin'); await page.waitForTimeout(500);
  await page.locator('#left select[aria-label="効果音"]').selectOption('キラーン'); await page.waitForTimeout(800);
  await page.locator('#left select[aria-label="表情"]').selectOption('smug'); await page.waitForTimeout(500);
  console.log('edited', JSON.stringify((await lines())[2]), 'learned', await ev(() => localStorage.getItem('lvs.directionExamples')));
  console.log('spin', JSON.stringify(await ev(() => [...document.querySelectorAll('.stage .charwrap')].map(w => w.style.transform))));
  await shot('43-line-editor');
  // 反転
  await ev(() => { const L = window.__lvs; L.P().chars[1].flip = true; L.emit('seek'); }); await page.waitForTimeout(300);
  // 書き出し（立ち絵あり）
  const exp = async (name) => {
    const f = path.join(out, name); try { fs.unlinkSync(f); } catch {}
    await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, f);
    await page.keyboard.press('Control+e'); await page.waitForTimeout(700);
    await page.locator('.modal button', { hasText: '書き出す' }).click();
    await page.waitForFunction(() => /完了|失敗/.test(document.querySelector('.modal h2')?.textContent || ''), null, { timeout: 180000 });
    console.log(name, await page.locator('.modal h2').textContent(), '|', (await page.locator('.modal .mb').textContent()).slice(-500), fs.existsSync(f) ? fs.statSync(f).size : 'missing');
    await page.keyboard.press('Escape'); await page.locator('.modal button', { hasText: '閉じる' }).click().catch(() => {}); await page.waitForTimeout(300);
  };
  await exp('yk-fx.mp4');
  // 立ち絵なし
  await ev(() => { const L = window.__lvs; L.P().noTachie = true; L.emit('seek'); L.refresh(); }); await page.waitForTimeout(400);
  console.log('noTachie wraps', await ev(() => document.querySelectorAll('.stage .charwrap').length));
  await shot('44-no-tachie');
  await exp('yk-notachie.mp4');
  console.log('T', JSON.stringify({ fx: fxLine, emo: emoLine, third: (await lines())[2] }));
};
