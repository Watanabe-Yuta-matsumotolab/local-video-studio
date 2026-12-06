#!/usr/bin/env python3
"""Antigravity CLI（Gemini）に台本を別の目で採点させる（セカンドオピニオン）。

使い方:
    py -3 second_opinion.py <script.txt> [--model gemini-4-argon-medium] [--out review-agy.md]

台本（と同じフォルダーの plan.md、characters/profiles.json）を Gemini に渡し、yukkuri-review と同じ7項目で採点させる。
台本は Google のサーバーへ送られ、利用者のアカウントの利用枠を使う。ファイルは書き換えさせない（--mode plan）。
"""
import argparse, json, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
ITEMS = ['キャラクターの一貫性', '会話の自然さ', 'テンポ・間', 'ボケとツッコミ（解説・ストーリーは笑い・緩急）', '冗長さ', '事実の確かさ', '飽きさせない展開']
SCHEMA = {"type": "object", "properties": {
    "scores": {"type": "array", "items": {"type": "object", "properties": {"item": {"type": "string"}, "score": {"type": "integer"}, "reason": {"type": "string"}}, "required": ["item", "score", "reason"]}},
    "fixes": {"type": "array", "items": {"type": "object", "properties": {"line": {"type": "integer"}, "problem": {"type": "string"}, "suggestion": {"type": "string"}}, "required": ["line", "problem", "suggestion"]}},
    "summary": {"type": "string"}}, "required": ["scores", "fixes", "summary"]}


def find_agy():
    p = shutil.which('agy') or shutil.which('agy.exe')
    if p:
        return p
    c = Path(os.environ.get('LOCALAPPDATA', '')) / 'agy' / 'bin' / 'agy.exe'
    return str(c) if c.exists() else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('script')
    ap.add_argument('--model', default='gemini-4-argon-medium')
    ap.add_argument('--out', default=None)
    a = ap.parse_args()
    agy = find_agy()
    if not agy:
        sys.exit('Antigravity CLI（agy）が見つかりません。導入していないときはこの手順を飛ばしてください。')
    src = Path(a.script).resolve()
    # 行番号を付けた写しを作業用フォルダーに置いて渡す（Gemini が行番号を正しく指せるように）
    work = Path(tempfile.mkdtemp(prefix='agy-review-'))
    numbered = '\n'.join(f'{i + 1:3d}| {l}' for i, l in enumerate(src.read_text(encoding='utf-8-sig').splitlines()))
    (work / 'script_numbered.txt').write_text(numbered, encoding='utf-8')
    refs = ['@script_numbered.txt']
    plan = src.with_name('plan.md')
    if plan.exists():
        shutil.copy(plan, work / 'plan.md'); refs.append('@plan.md')
    prof = ROOT / 'characters' / 'profiles.json'
    if prof.exists():
        shutil.copy(prof, work / 'profiles.json'); refs.append('@profiles.json')
    prompt = (' '.join(refs) + '\nあなたはゆっくり動画（霊夢・魔理沙などの掛け合い動画）の台本の編集者です。添付の台本（行頭の数字が行番号）を、'
              '企画書とキャラクター設定に照らして採点してください。ツールは使わず、添付のファイルだけを読んで答えてください。\n'
              '採点項目（各0〜5点）：' + '／'.join(ITEMS) + '\n'
              '台本の書式：「名前：セリフ」、行末の {…} は表情・動き・効果音の指定、行頭の @mm:ss は映像の時刻、## は章、# はコメント。\n'
              '根拠には行番号を添え、直すべき点（fixes）は効果の大きい順に最大8件。良い点を褒めるより、問題を具体的に挙げること。'
              '実況の台本では、映像を見られないので「事実の確かさ」は台本の中の矛盾だけで判断すること。summary は日本語3文以内。')
    r = subprocess.run([agy, '-p', prompt, '--model', a.model, '--mode', 'plan', '--output-format', 'json', '--json-schema', json.dumps(SCHEMA, ensure_ascii=False),
                        '--print-timeout', '300s', '--disable-slash-commands'], cwd=work, capture_output=True, timeout=420)
    shutil.rmtree(work, ignore_errors=True)
    env = json.loads(r.stdout.decode('utf-8', 'replace') or '{}')
    if env.get('status') != 'SUCCESS':
        sys.exit(f"agy が失敗しました：{env.get('status')} {r.stderr.decode('utf-8', 'replace')[-400:]}")
    m = re.search(r'\{[\s\S]*\}', env.get('response', ''))
    res = json.loads(m.group(0)) if m else {}
    total = sum(max(0, min(5, int(s.get('score', 0)))) for s in res.get('scores', []))
    lines = [f'# セカンドオピニオン（Antigravity CLI・{a.model}）', '', f"合計 **{total}/{5 * len(res.get('scores', []))}**", '', res.get('summary', ''), '',
             '| 項目 | 点 | 根拠 |', '|---|---|---|']
    lines += [f"| {s.get('item')} | {s.get('score')} | {s.get('reason')} |" for s in res.get('scores', [])]
    lines += ['', '## 直すべき点', ''] + [f"{i + 1}. {f.get('line')}行目：{f.get('problem')} → {f.get('suggestion')}" for i, f in enumerate(res.get('fixes', []))]
    out = Path(a.out) if a.out else src.with_name('review-agy.md')
    out.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print('\n'.join(lines))
    print(f"\n（{env.get('duration_seconds', 0):.0f}秒、入力 {env.get('usage', {}).get('input_tokens')} トークン）→ {out}")


if __name__ == '__main__':
    main()
