#!/usr/bin/env python3
"""ゆっくり台本（Local Video Studio 形式）の機械チェック。

使い方:
    py -3 check_script.py <script.txt> [--profiles <profiles.json>] [--sounds <sounds フォルダー>] [--json]

調べること: 推定の長さと目標との差、話者の偏りと連続、長すぎる行、
キャラクター設定の「使わない言葉」、演出指定（{}）の書き間違いと量、時刻指定の順番、章の長さ。
外部への通信はしない。標準ライブラリだけを使う。
"""
import argparse, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]  # LocalVideoStudio
CPS, GAP = 6.8, 0.25  # Windows 標準音声・速さ1.1倍の実測値と、アプリの既定の行間

EMOTIONS = ['ふつう', '喜び', '怒り', '悲しみ', '驚き', 'ドヤ顔', '照れ', '焦り', '呆れ']
FX = ['ジャンプ', 'ぶるぶる震える', 'くるくる回転', 'うなずく', '振り向く（反転）', 'ずいっと寄る']
SE_BUILTIN = ['ピコン', 'ドン', 'ガーン', 'キラーン', 'びっくり', 'ブブー', 'ピンポン']
EMO_ALIAS = ['普通', '通常', '笑顔', '嬉', 'うれし', '楽し', '怒', '悲', '泣', '驚', 'ドヤ', '照', '焦', '困', '呆', 'ジト']
FX_ALIAS = ['跳ね', '震え', 'ぶるぶる', '回転', 'くるくる', '頷', '反転', '振り向', '寄る', 'ずいっと', 'ズーム']


def classify(tok, ses):
    if tok in ses:
        return 'se'
    if tok in EMOTIONS:
        return 'emotion'
    if any(v == tok or v.startswith(tok) for v in FX):
        return 'fx'
    if any(a in tok for a in FX_ALIAS):
        return 'fx'
    if any(a in tok for a in EMO_ALIAS):
        return 'emotion'
    return None


def parse(text, ses):
    text = text.lstrip('﻿')
    meta, off = {}, 0
    m = re.match(r'^\s*---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)', text)
    if m:
        for l in m.group(1).splitlines():
            mm = re.match(r'^\s*([\w-]+)\s*:\s*(.+)$', l)
            if mm:
                meta[mm.group(1)] = mm.group(2).strip()
        off = m.group(0).count('\n')
        text = text[m.end():]
    lines, scenes, warn = [], [], []
    cur, scene = None, '（見出しなし）'
    for k, raw in enumerate(text.splitlines()):
        no = k + 1 + off
        line = raw.strip()
        if not line:
            continue
        hm = re.match(r'^##+\s*(.+)$', line)
        if hm:
            scene = hm.group(1).strip()
            scenes.append({'name': scene, 'no': no})
            continue
        if line.startswith('#') or line.startswith('//'):
            continue
        at = None
        am = re.match(r'^@(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s*', line)
        if am:
            at = int(am.group(1) or 0) * 3600 + int(am.group(2)) * 60 + float(am.group(3))
            line = line[am.end():]
        dirs = {}
        dm = re.search(r'\s*[{｛]([^}｝]*)[}｝]\s*$', line)
        if dm:
            for tok in [t for t in re.split(r'[\s,、／/]+', dm.group(1)) if t]:
                kind = classify(tok, ses)
                if kind:
                    dirs[kind] = tok
                else:
                    warn.append(f'{no}行目：演出「{tok}」は表情・動き・効果音のどれにも当たりません')
            line = line[:dm.start()]
        nm = re.match(r'^([^：:「\s]{1,10})\s*[：:]\s*(.+)$', line) or re.match(r'^([^：:「\s]{1,10})「(.+?)」?$', line)
        said = line
        if nm:
            cur, said = nm.group(1), nm.group(2).strip()
        if said:
            lines.append({'no': no, 'name': cur or '（不明）', 'text': said, 'at': at, 'dir': dirs, 'scene': scene})
    return meta, lines, scenes, warn


def to_sec(s):
    if not s:
        return None
    parts = [float(x) for x in str(s).split(':')]
    sec = 0.0
    for p in parts:
        sec = sec * 60 + p
    return sec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('script')
    ap.add_argument('--profiles', default=str(ROOT / 'characters' / 'profiles.json'))
    ap.add_argument('--sounds', default=str(ROOT / 'sounds'))
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args()

    ses = list(SE_BUILTIN)
    sd = Path(a.sounds)
    if sd.is_dir():
        ses += [p.stem for p in sd.iterdir() if p.suffix.lower() in ('.wav', '.mp3', '.m4a', '.ogg', '.flac')]
    try:
        profiles = json.loads(Path(a.profiles).read_text(encoding='utf-8-sig')).get('characters', {})
    except Exception:
        profiles = {}

    meta, lines, scenes, warn = parse(Path(a.script).read_text(encoding='utf-8-sig'), ses)
    issues = list(warn)
    if not lines:
        print('セリフが1行もありません'); sys.exit(1)

    chars = sum(len(l['text']) for l in lines)
    est = chars / CPS + len(lines) * GAP
    last_at = max((l['at'] for l in lines if l['at'] is not None), default=0)
    est_total = max(est, last_at)
    target = to_sec(meta.get('target'))

    # 話者
    count = {}
    for l in lines:
        count[l['name']] = count.get(l['name'], 0) + 1
    for n in count:
        if profiles and n not in profiles:
            issues.append(f'キャラクター設定にない話者：{n}（yukkuri-characters で追加するか、名前を合わせる）')
    run, prev, worst = 0, None, (0, None, 0)
    for l in lines:
        run = run + 1 if l['name'] == prev else 1
        prev = l['name']
        if run > worst[0]:
            worst = (run, l['name'], l['no'])
    if worst[0] >= 5:
        issues.append(f'{worst[2]}行目まで {worst[1]} が {worst[0]}行続けて話しています（4行以内が目安）')

    # 行の長さ
    for l in lines:
        n = len(l['text'])
        if n > 40:
            issues.append(f"{l['no']}行目：{n}文字（40文字以内が目安）")

    # 口調
    for l in lines:
        p = profiles.get(l['name']) or {}
        for w in p.get('avoid', []):
            core = w.replace('〜', '')
            if core and core in l['text']:
                issues.append(f"{l['no']}行目：{l['name']} の設定で使わない言葉「{w}」があります")

    # 演出の量
    fx = sum(1 for l in lines if 'fx' in l['dir'])
    se = sum(1 for l in lines if 'se' in l['dir'])
    if fx > len(lines) * 0.3:
        issues.append(f'動きの指定が多すぎます（{fx}/{len(lines)}行。3割まで）')
    if se > len(lines) * 0.2:
        issues.append(f'効果音の指定が多すぎます（{se}/{len(lines)}行。2割まで）')
    for i in range(1, len(lines)):
        for k in ('fx', 'se'):
            if k in lines[i]['dir'] and lines[i - 1]['dir'].get(k) == lines[i]['dir'][k]:
                issues.append(f"{lines[i]['no']}行目：同じ{'動き' if k == 'fx' else '効果音'}が2行続いています")

    # 時刻指定
    ats = [(l['no'], l['at']) for l in lines if l['at'] is not None]
    for (n1, t1), (n2, t2) in zip(ats, ats[1:]):
        if t2 < t1:
            issues.append(f'{n2}行目：時刻指定が前の行（{n1}行目）より早くなっています')

    # 章の長さ（再フックの間隔）
    sec_by_scene = {}
    for l in lines:
        sec_by_scene[l['scene']] = sec_by_scene.get(l['scene'], 0) + len(l['text']) / CPS + GAP
    for s, sec in sec_by_scene.items():
        if sec > 100:
            issues.append(f'章「{s}」が約{sec:.0f}秒あります（90秒前後で区切り、再フックを入れる）')

    if target:
        diff = (est_total - target) / target
        if abs(diff) > 0.15:
            issues.append(f'推定の長さ {est_total:.0f}秒 が目標 {target:.0f}秒 から {diff:+.0%} ずれています（±15%以内が目安）')

    result = {
        'meta': meta, 'lines': len(lines), 'chars': chars, 'estimated_sec': round(est_total, 1), 'target_sec': target,
        'speakers': count, 'scenes': [s['name'] for s in scenes], 'fx_lines': fx, 'se_lines': se,
        'timed_lines': len(ats), 'issues': issues,
    }
    if a.json:
        print(json.dumps(result, ensure_ascii=False, indent=1))
        return
    print(f"行数 {len(lines)} / 文字数 {chars} / 推定 {est_total:.0f}秒" + (f"（目標 {target:.0f}秒）" if target else ''))
    print('話者：' + '、'.join(f'{k} {v}行' for k, v in count.items()))
    print(f"章：{len(scenes)}  動きの指定：{fx}行  効果音の指定：{se}行  時刻指定：{len(ats)}行")
    print(f'要確認：{len(issues)}件')
    for i in issues:
        print(' - ' + i)


if __name__ == '__main__':
    main()
