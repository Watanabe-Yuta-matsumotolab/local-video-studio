// 開発用：Electron を起動して操作を自動実行し、スクリーンショットを保存する
// 使い方: node scripts/drive.js <出力フォルダ> <シナリオ.js>
const { _electron: electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), os = require('os');
(async () => {
  const out = path.resolve(process.argv[2]); fs.mkdirSync(out, { recursive: true });
  const scenario = require(path.resolve(process.argv[3]));
  const userData = process.env.LVS_USERDATA || fs.mkdtempSync(path.join(os.tmpdir(), 'lvs-test-'));
  const env = { ...process.env }; delete env.CHROME_CRASHPAD_PIPE_NAME; delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + userData], cwd: path.resolve(__dirname, '..'), env });
  const page = await app.firstWindow();
  const logs = [];
  page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
  await page.waitForFunction(() => window.__lvs, null, { timeout: 15000 }).catch(() => logs.push('init timeout'));
  const shot = async n => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(out, n + '.png') }); };
  try { await scenario({ app, page, shot, out, media: path.resolve(__dirname, '..', 'test-media'), userData }); }
  catch (e) { logs.push('[scenario] ' + (e.stack || e)); await shot('error').catch(() => {}); }
  console.log(logs.length ? logs.join('\n') : 'NO CONSOLE ERRORS');
  await app.close();
})();
