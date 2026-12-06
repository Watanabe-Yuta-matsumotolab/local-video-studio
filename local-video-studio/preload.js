const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = async (k, ...a) => { const r = await ipcRenderer.invoke(k, ...a); if (r && r.e) throw new Error(r.e); return r ? r.v : undefined; };
const names = ['pickMedia', 'probe', 'thumb', 'waveform', 'silence', 'loudness', 'makeProxy', 'exists', 'systemInfo', 'comms', 'pickSave', 'pickOpen', 'writeText', 'readText', 'autosavePath', 'export', 'cancelExport', 'reveal', 'confirm', 'installWhisper', 'removeWhisper', 'transcribe', 'llm', 'setTitle', 'charParts', 'findCharFolder', 'pickCharFolder', 'seList', 'profiles', 'saveTraining', 'openPath', 'projectsDir', 'pickScript', 'ttsStatus', 'tts', 'sidecarText', 'imageData', 'savePng', 'pickAudio'];
const api = {};
for (const n of names) api[n] = (...a) => call(n, ...a);
api.on = (ch, fn) => { if (['export-progress', 'proxy-progress', 'asr-progress', 'comms', 'tts-progress'].includes(ch)) ipcRenderer.on(ch, (_, v) => fn(v)); };
api.fileUrl = p => 'file:///' + String(p).split('\\').join('/').split('/').map((x, i) => (i === 0 && /^[A-Za-z]:$/.test(x) ? x : encodeURIComponent(x))).join('/');
api.pathOf = file => webUtils.getPathForFile(file);
contextBridge.exposeInMainWorld('lvs', api);
