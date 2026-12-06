#!/usr/bin/env python3
"""長時間のプレイ録画から見どころの候補を探す。

使い方:
    py -3 scan_footage.py <録画ファイル> <出力フォルダー> [--step 30] [--engine auto|agy|ollama] [--model ...]

1. 録画から step 秒おきにフレームを抜き、番号を書き込む（ffmpeg）。
2. 36コマずつの一覧画像（6列×6行）にする。
3. 一覧画像ごとに AI に「どのコマで何が起きているか」と見どころの点数（1〜5）を聞く。
   - agy   : Antigravity CLI（Gemini。画像は Google のサーバーへ送られる。利用者のアカウントの利用枠を使う）
   - ollama: ローカルの gemma4（外部に送らない。精度は agy より低め）
   - auto  : agy があれば agy、なければ ollama
4. footage.json（全コマの記録）と footage.md（時系列の表と見どころ上位）を書き出す。
"""
import argparse, base64, concurrent.futures as cf, json, os, re, shutil, subprocess, sys, time, urllib.request
from pathlib import Path

PER_SHEET, COLS = 36, 6
FONT = 'C\\:/Windows/Fonts/arial.ttf'
SCHEMA = {"type": "object", "properties": {"events": {"type": "array", "items": {"type": "object", "properties": {
    "frame": {"type": "integer"}, "what": {"type": "string"}, "kind": {"type": "string"}, "score": {"type": "integer"}},
    "required": ["frame", "what", "score"]}}}, "required": ["events"]}


def prompt_for(first, last, step, game):
    return (f'この画像は{game}のプレイ録画から {step} 秒おきに切り出したフレームを、左上から右へ6列で並べた一覧です。'
            f'各コマの左上の黄色い数字がコマ番号です（{first}〜{last}）。画像だけを見て、ツールは使わずに答えてください。\n'
            '各コマで起きていることを30文字以内の日本語で書き、動画の見どころとしての点数を1〜5で付けてください。\n'
            '高い点：戦闘、敵が近い、爆発、ダメージ、死亡、珍しい物や新しい場所の発見、建物の完成、事故（溶岩・落下など）。\n'
            '低い点（1）：メニューやインベントリの画面、暗くて何も分からない、同じ作業の繰り返し。\n'
            'kind は 戦闘／発見／移動／建築／クラフト／採掘／村／事故／メニュー／その他 のどれか。見えないことは推測しない。\n'
            'JSONだけを返す：{"events":[{"frame":番号,"what":"…","kind":"…","score":1〜5}]}（すべてのコマを返す）')


def find_agy():
    p = shutil.which('agy') or shutil.which('agy.exe')
    if p:
        return p
    cand = Path(os.environ.get('LOCALAPPDATA', '')) / 'agy' / 'bin' / 'agy.exe'
    return str(cand) if cand.exists() else None


def first_json(text, key=None):
    """文字列の中の JSON オブジェクトを順に読み、key を持つ最初のもの（key なしなら最初のもの）を返す。"""
    dec, i, text = json.JSONDecoder(), 0, text or ''
    while True:
        i = text.find('{', i)
        if i < 0:
            return None
        try:
            obj, end = dec.raw_decode(text, i)
            if isinstance(obj, dict) and (key is None or key in obj):
                return obj
            i = end
        except ValueError:
            i += 1


def parse_json(text):
    return first_json(text, 'events') or {"events": []}


def ask_agy(agy, sheet, prompt, model, cwd):
    args = [agy, '-p', f'@{sheet.name} ' + prompt, '--model', model, '--mode', 'plan', '--output-format', 'json',
            '--json-schema', json.dumps(SCHEMA), '--print-timeout', '300s', '--disable-slash-commands']
    last = None
    for _ in range(2):  # 応答の形が崩れたときは1回だけやり直す
        r = subprocess.run(args, cwd=cwd, capture_output=True, timeout=420)
        env = first_json(r.stdout.decode('utf-8', 'replace'), 'status') or {}
        if env.get('status') == 'SUCCESS':
            res = parse_json(env.get('response', ''))
            if res['events']:
                return res
        last = f"agy: {env.get('status')} {r.stderr.decode('utf-8', 'replace')[-300:]}"
    raise RuntimeError(last or 'agy: 応答を読めませんでした')


def ask_ollama(sheet, prompt, model):
    body = {"model": model, "stream": False, "think": False, "format": "json", "options": {"temperature": 0.2},
            "messages": [{"role": "user", "content": prompt, "images": [base64.b64encode(sheet.read_bytes()).decode()]}]}
    req = urllib.request.Request('http://127.0.0.1:11434/api/chat', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=600) as res:
        return parse_json(json.loads(res.read())['message']['content'])


def fmt(t):
    return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{int(t % 60):02d}'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('video'); ap.add_argument('out')
    ap.add_argument('--step', type=float, default=30)
    ap.add_argument('--engine', default='auto', choices=['auto', 'agy', 'ollama'])
    ap.add_argument('--model', default=None, help='agy: gemini-3.8-flash-medium（既定）／ollama: gemma4:12b-it-qat（既定）')
    ap.add_argument('--game', default='マインクラフト')
    a = ap.parse_args()
    out = Path(a.out); frames = out / 'frames'; frames.mkdir(parents=True, exist_ok=True)
    agy = find_agy()
    engine = a.engine if a.engine != 'auto' else ('agy' if agy else 'ollama')
    if engine == 'agy' and not agy:
        sys.exit('Antigravity CLI（agy）が見つかりません')
    model = a.model or ('gemini-3.8-flash-medium' if engine == 'agy' else 'gemma4:12b-it-qat')

    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', a.video], capture_output=True).stdout)
    times = [5 + k * a.step for k in range(int((dur - 5) // a.step) + 1)]
    t0 = time.time()

    def grab(k):
        f = frames / f'{k:04d}.jpg'
        if not f.exists():
            vf = f"scale=384:-2,drawtext=fontfile='{FONT}':text='{k}':x=6:y=6:fontsize=30:fontcolor=yellow:box=1:boxcolor=black@0.75:boxborderw=4"
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(times[k]), '-i', a.video, '-frames:v', '1', '-vf', vf, '-q:v', '4', str(f)], capture_output=True)
        return f.exists()
    with cf.ThreadPoolExecutor(4) as ex:
        ok = sum(ex.map(grab, range(len(times))))
    print(f'フレーム {ok}/{len(times)} 枚（{time.time() - t0:.0f}秒）', flush=True)

    events = {}
    for s in range(0, len(times), PER_SHEET):
        ks = list(range(s, min(len(times), s + PER_SHEET)))
        sheet = out / f'sheet_{s // PER_SHEET:02d}.jpg'
        if not sheet.exists():
            lst = out / 'list.txt'
            lst.write_text('\n'.join(f"file '{(frames / f'{k:04d}.jpg').as_posix()}'" for k in ks), encoding='utf-8')
            rows = (len(ks) + COLS - 1) // COLS
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(lst), '-vf', f'tile={COLS}x{rows}:padding=2', '-frames:v', '1', str(sheet)], capture_output=True)
        t1 = time.time()
        cache = out / f'sheet_{s // PER_SHEET:02d}.{engine}.json'  # 一覧ごとの結果を残し、やり直すときは失敗した一覧だけ聞く
        try:
            if cache.exists():
                res = json.loads(cache.read_text(encoding='utf-8'))
            else:
                res = ask_agy(agy, sheet, prompt_for(ks[0], ks[-1], a.step, a.game), model, out) if engine == 'agy' else ask_ollama(sheet, prompt_for(ks[0], ks[-1], a.step, a.game), model)
                cache.write_text(json.dumps(res, ensure_ascii=False), encoding='utf-8')
        except Exception as e:
            print(f'  一覧 {s // PER_SHEET}: 失敗 {e}', flush=True); continue
        n = 0
        for e in res.get('events', []):
            k = int(e.get('frame', -1))
            if k in ks:
                events[k] = {'frame': k, 't': times[k], 'time': fmt(times[k]), 'what': str(e.get('what', ''))[:60], 'kind': e.get('kind', ''), 'score': max(1, min(5, int(e.get('score', 1))))}
                n += 1
        print(f'  一覧 {s // PER_SHEET}（{fmt(times[ks[0]])}〜{fmt(times[ks[-1]])}）：{n}/{len(ks)}コマ、{time.time() - t1:.0f}秒', flush=True)

    ev = [events[k] for k in sorted(events)]
    (out / 'footage.json').write_text(json.dumps({'video': a.video, 'duration': dur, 'step': a.step, 'engine': engine, 'model': model, 'events': ev}, ensure_ascii=False, indent=1), encoding='utf-8')
    # 見どころ：点数4以上のコマを、前後のコマとまとめて区間にする
    spans = []
    for e in ev:
        if e['score'] >= 4:
            a0, b0 = max(0, e['t'] - a.step * 0.7), min(dur, e['t'] + a.step * 0.5)
            if spans and a0 <= spans[-1]['b']:
                spans[-1]['b'] = b0; spans[-1]['score'] = max(spans[-1]['score'], e['score']); spans[-1]['what'].append(e['what'])
            else:
                spans.append({'a': a0, 'b': b0, 'score': e['score'], 'what': [e['what']]})
    lines = [f'# 録画の下調べ：{Path(a.video).name}', '', f'- 長さ {fmt(dur)}、{a.step:.0f}秒おき {len(times)}コマ、AI：{engine}（{model}）', f'- 一覧画像：sheet_NN.jpg（コマ番号は画像の左上）', '',
             '## 見どころの候補（点数4以上をまとめた区間。前後は実際の映像で確かめて詰めること）', '', '| 区間 | 点 | 内容 |', '|---|---|---|']
    for sp in sorted(spans, key=lambda x: (-x['score'], x['a'])):
        lines.append(f"| {fmt(sp['a'])}–{fmt(sp['b'])} | {sp['score']} | {' ／ '.join(dict.fromkeys(sp['what']))[:120]} |")
    lines += ['', '## 時系列', '', '| コマ | 時刻 | 点 | 種類 | 内容 |', '|---|---|---|---|---|']
    lines += [f"| {e['frame']} | {e['time']} | {e['score']} | {e['kind']} | {e['what']} |" for e in ev]
    (out / 'footage.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'完了：{len(ev)}コマを記録、見どころ候補 {len(spans)}区間（{time.time() - t0:.0f}秒）→ {out / "footage.md"}')


if __name__ == '__main__':
    main()
