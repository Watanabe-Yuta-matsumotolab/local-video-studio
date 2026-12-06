// 音声認識ワーカー（Electron utilityProcess）。モデルは PC 内に保存し、音声は外に送らない。
let tf = null, asr = null;
async function load(msg, allowRemote) {
  if (!tf) tf = await import('@huggingface/transformers');
  tf.env.cacheDir = msg.cacheDir;
  tf.env.allowLocalModels = false;
  tf.env.allowRemoteModels = allowRemote;
  if (asr) return asr;
  const opts = {
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
    progress_callback: p => { if (p.status === 'progress') process.parentPort.postMessage({ type: 'progress', phase: 'download', file: p.file, p: (p.progress || 0) / 100 }); }
  };
  try { asr = await tf.pipeline('automatic-speech-recognition', msg.model, { ...opts, device: 'dml' }); }
  catch (e) { asr = await tf.pipeline('automatic-speech-recognition', msg.model, { ...opts, device: 'cpu' }); }
  return asr;
}
process.parentPort.on('message', async ({ data: msg }) => {
  try {
    if (msg.cmd === 'install') { await load(msg, true); process.parentPort.postMessage({ id: msg.id, result: true }); return; }
    if (msg.cmd === 'transcribe') {
      const pipe = await load(msg, false);
      const audio = msg.audio instanceof Float32Array ? msg.audio : new Float32Array(msg.audio);
      const total = audio.length / 16000;
      // 30秒ごとに区切って進行を返す（境界は5秒重ねる）
      const WIN = 30, out = [];
      for (let t0 = 0; t0 < total; t0 += WIN) {
        const seg = audio.subarray(Math.floor(t0 * 16000), Math.floor(Math.min(total, t0 + WIN) * 16000));
        if (seg.length < 1600) break;
        const r = await pipe(seg, { language: msg.language || 'japanese', task: 'transcribe', return_timestamps: true });
        for (const c of r.chunks || []) {
          const a = c.timestamp?.[0], b = c.timestamp?.[1];
          const text = (c.text || '').trim();
          if (a == null || !text) continue;
          out.push({ a: t0 + a, b: t0 + (b ?? Math.min(WIN, a + 3)), text });
        }
        process.parentPort.postMessage({ type: 'progress', phase: 'transcribe', p: Math.min(1, (t0 + WIN) / total) });
      }
      process.parentPort.postMessage({ id: msg.id, result: out });
    }
  } catch (e) { process.parentPort.postMessage({ id: msg.id, error: e.message || String(e) }); }
});
