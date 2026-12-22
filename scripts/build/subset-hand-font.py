#!/usr/bin/env python3
"""把手写体切成「热片 / 次高频片 / 扩展片」三片，并把 unicode-range 写回 host.html。

背景（v3.43 两片 → v3.52 三片）：`ZCOOLKuaiLe-Regular.woff2` 全量 851KB 是纸墙
引擎冷启动最大单项。v3.44 切成「常用片 451KB（GB2312 一级 3755 + ASCII + 标点，
无 range 永远下）+ 扩展片 423KB（range 按需）」。v3.52 再把常用片按真实频次劈成：

  · 热片（`ZCOOLKuaiLe-Regular.woff2`，文件名沿用，无 unicode-range，永远下载）：
    频次表 top-N 超高频字 + ASCII + 常用标点。
  · 次高频片（`ZCOOLKuaiLe-Mid.woff2`，`HANDFONT-MID-RANGE` 标记区）：GB2312 一级里
    排名 N 之后的字，range 按需。
  · 扩展片（`ZCOOLKuaiLe-Ext.woff2`，`HANDFONT-EXT-RANGE` 标记区）：字体里剩下的
    二级字 / 生僻字 / 全角符号，range 按需。

频次依据见 `scripts/build/data/zhfreq-wordfreq.json`（wordfreq 3.1.1，派生结果；
来源/许可/交叉校验写在 `docs/research/hand-font-frequency.md`）。**禁止**按 GB2312
顺序、笔画数等无频次依据切分；**禁止**退回全量单文件或静态砍字（歌词是任意文本）。

用法（需要 fonttools + brotli，仓库未内置；本机用 venv）：

    python3 -m venv /tmp/fontenv && /tmp/fontenv/bin/pip install fonttools brotli
    /tmp/fontenv/bin/python scripts/build/subset-hand-font.py [--hot 1200] [--check] [--bands 800,1200,1600]

--check 只校验现状（不写文件）：三片并集 == TTF 字形、range 两两互斥、range 与片内
字形一致、逐字宽度与全量 TTF 一致；任一不过非零退出。
--bands 只出三档实测表（热/中/扩字节、典型歌词覆盖率），不写字体与 host.html。
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FONT_DIR = os.path.join(ROOT, 'public/marble-drop/fonts')
TTF = os.path.join(FONT_DIR, 'ZCOOLKuaiLe-Regular.ttf')
HOT_WOFF2 = os.path.join(FONT_DIR, 'ZCOOLKuaiLe-Regular.woff2')
MID_WOFF2 = os.path.join(FONT_DIR, 'ZCOOLKuaiLe-Mid.woff2')
EXT_WOFF2 = os.path.join(FONT_DIR, 'ZCOOLKuaiLe-Ext.woff2')
HOST = os.path.join(ROOT, 'public/marble-drop/host.html')
FREQ_JSON = os.path.join(ROOT, 'scripts/build/data/zhfreq-wordfreq.json')

MARK_MID_S, MARK_MID_E = '/* HANDFONT-MID-RANGE:start */', '/* HANDFONT-MID-RANGE:end */'
MARK_EXT_S, MARK_EXT_E = '/* HANDFONT-EXT-RANGE:start */', '/* HANDFONT-EXT-RANGE:end */'

ASCII = ''.join(chr(c) for c in range(0x20, 0x7F))
PUNCT = (
    '，。、；：？！“”‘’（）《》〈〉【】〔〕—…·～％＋－×÷＝「」『』'
    '０１２３４５６７８９'
    '♪♫♬☆★●○◆◇■□▲△▼▽→←↑↓'
)

# 生僻字用例（GB2312 二级 + 生僻字；实际以 TTF 字形为准过滤）
RARE_SAMPLE = '魑魍魉饕餮缱绻龌龊旖旎缱绻'


def gb2312_level1():
    out = []
    for b1 in range(0xB0, 0xD8):          # GB2312 一级汉字：区 16–55
        for b2 in range(0xA1, 0xFF):
            try:
                out.append(bytes([b1, b2]).decode('gb2312'))
            except UnicodeDecodeError:
                continue
    return list(dict.fromkeys(out))


def ranges_of(chars):
    cps = sorted(ord(c) for c in chars)
    if not cps:
        return []
    spans, start, prev = [], cps[0], cps[0]
    for cp in cps[1:]:
        if cp == prev + 1:
            prev = cp
            continue
        spans.append((start, prev))
        start = prev = cp
    spans.append((start, prev))
    return spans


def css_ranges(chars):
    return ', '.join(
        f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in ranges_of(chars)
    )


def font_chars(path):
    from fontTools.ttLib import TTFont
    return {chr(c) for c in TTFont(path, lazy=True).getBestCmap()}


def load_freq_rank():
    with open(FREQ_JSON, encoding='utf-8') as fh:
        data = json.load(fh)
    return [e['ch'] for e in data['chars']]


# TTF cmap 里 0x00 / 0x0D 是 .notdef 残留（无轮廓，pyftsubset 一律丢弃），
# 不是展示字形，不纳入切片并集。
CONTROL = {chr(0x00), chr(0x0D)}


def split_sets(hot_n):
    """返回 (hot, mid, ext) 三个字符集合，两两互斥、并集 == TTF 展示字形。"""
    covered = font_chars(TTF) - CONTROL
    gb1 = {c for c in gb2312_level1() if c in covered}
    rank = [ch for ch in load_freq_rank() if ch in covered]
    hot = set(rank[:hot_n]) | set(ASCII) | set(PUNCT)
    hot &= covered
    mid = gb1 - hot
    ext = covered - hot - mid
    return hot, mid, ext


def subset(chars, out):
    with tempfile.NamedTemporaryFile('w', suffix='.txt', delete=False, encoding='utf-8') as fh:
        fh.write(''.join(sorted(chars)))
        txt = fh.name
    try:
        tool = os.path.join(os.path.dirname(sys.executable), 'pyftsubset')
        subprocess.run(
            [tool if os.path.exists(tool) else 'pyftsubset', TTF,
             f'--text-file={txt}', '--flavor=woff2', '--layout-features=*',
             '--no-hinting', '--desubroutinize', f'--output-file={out}'],
            check=True,
        )
    finally:
        os.unlink(txt)


def lyric_sets():
    """覆盖率用例：demo 示例歌词、自动歌词池、生僻字串（只读仓库源文件）。"""
    demo = []
    demo_src = open(os.path.join(ROOT, 'web/src/demo.js'), encoding='utf-8').read()
    demo += re.findall(r"text: '([^']+)'", demo_src)
    auto_src = open(os.path.join(ROOT, 'web/src/autoLyrics.js'), encoding='utf-8').read()
    auto = re.findall(r"'([^']{2,})'", auto_src)
    rare = list(RARE_SAMPLE)
    return {
        'demo 示例歌词': set(''.join(demo)),
        '自动歌词池': set(''.join(auto)),
        '生僻字串': set(rare),
    }


def coverage_report(hot, mid, ext):
    rows = []
    for name, chars in lyric_sets().items():
        chars &= font_chars(TTF)
        if not chars:
            continue
        in_hot = chars & hot
        in_mid = chars & mid
        in_ext = chars & ext
        rows.append({
            'set': name, 'n': len(chars),
            'hot': len(in_hot), 'mid': len(in_mid), 'ext': len(in_ext),
            'hotPct': round(len(in_hot) / len(chars), 4),
        })
    return rows


def patch_host(mid_css, ext_css):
    src = open(HOST, encoding='utf-8').read()
    # 已存在标记区：只替换两段 range 内容
    if MARK_MID_S in src and MARK_EXT_S in src:
        src = re.sub(re.escape(MARK_MID_S) + r'.*?' + re.escape(MARK_MID_E),
                     f'{MARK_MID_S} unicode-range: {mid_css}; {MARK_MID_E}', src, flags=re.S)
        src = re.sub(re.escape(MARK_EXT_S) + r'.*?' + re.escape(MARK_EXT_E),
                     f'{MARK_EXT_S} unicode-range: {ext_css}; {MARK_EXT_E}', src, flags=re.S)
    else:
        block = (
            '  /* 三片（scripts/build/subset-hand-font.py 生成）：热片永远下，中片/扩片 range 按需 */\n'
            '  @font-face { font-family: "BallHand"; src: url("fonts/ZCOOLKuaiLe-Regular.woff2") format("woff2"); font-display: block; }\n'
            '  /* 次高频片：GB2312 一级排名 N 之后的字，按 unicode-range 按需（由脚本生成） */\n'
            '  @font-face { font-family: "BallHand"; src: url("fonts/ZCOOLKuaiLe-Mid.woff2") format("woff2"); font-display: block; '
            f'{MARK_MID_S} unicode-range: {mid_css}; {MARK_MID_E} }}\n'
            '  /* 扩展片：二级字 / 生僻字 / 全角符号，按 unicode-range 按需（由脚本生成） */\n'
            '  @font-face { font-family: "BallHand"; src: url("fonts/ZCOOLKuaiLe-Ext.woff2") format("woff2"); font-display: block; '
            f'{MARK_EXT_S} unicode-range: {ext_css}; {MARK_EXT_E} }}\n'
        )
        # 清掉旧版（两片）遗留的 BallHand @font-face 与其注释行，避免残留重复块
        src = re.sub(r'^  /\* 站酷快乐体.*\n', '', src, flags=re.M)
        src = re.sub(r'^  /\* 字体切两片.*\n', '', src, flags=re.M)
        src = re.sub(r'^  /\* 常用片.*\n', '', src, flags=re.M)
        src = re.sub(r'^  /\* 扩展片.*\n', '', src, flags=re.M)
        src = re.sub(r'^  @font-face \{ font-family: "BallHand".*\n', '', src, flags=re.M)
        if '<style>' not in src:
            raise SystemExit('host.html 里找不到 <style>，请手工检查')
        src = re.sub(r'(<style>\n)', r'\1' + block, src, count=1)
    open(HOST, 'w', encoding='utf-8').write(src)


def host_range_chars(src, mark_s, mark_e):
    m = re.search(re.escape(mark_s) + r' unicode-range: (.*?); ' + re.escape(mark_e), src, re.S)
    if not m:
        return None
    chars = set()
    for part in m.group(1).split(','):
        part = part.strip()
        if '-' in part:
            a, b = part.split('-')
            a = a[2:] if a.startswith('U+') else a
            for cp in range(int(a, 16), int(b, 16) + 1):
                chars.add(chr(cp))
        elif part:
            chars.add(chr(int(part[2:], 16)))
    return chars


def check(hot_n):
    from fontTools.ttLib import TTFont
    hot, mid, ext = split_sets(hot_n)
    covered = font_chars(TTF) - CONTROL
    ok = True

    # ① 并集 == TTF；② 两两互斥
    union = hot | mid | ext
    if union != covered:
        ok = False
        print('✗ 三片并集 != TTF 字形', f'缺 {len(covered - union)} / 多 {len(union - covered)}')
    else:
        print('✓ 三片并集 == TTF 字形（', len(covered), '字）')
    for a, b, name in ((hot, mid, '热/中'), (hot, ext, '热/扩'), (mid, ext, '中/扩')):
        overlap = a & b
        if overlap:
            ok = False
            print('✗ range 重叠', name, len(overlap))
    print('✓ 三片 range 两两互斥' if ok else '✗ 存在 range 重叠')

    src = open(HOST, encoding='utf-8').read()
    host_mid = host_range_chars(src, MARK_MID_S, MARK_MID_E)
    host_ext = host_range_chars(src, MARK_EXT_S, MARK_EXT_E)

    # ③ range 与片内字形一致
    for path, host_set, name in ((MID_WOFF2, host_mid, '中片'), (EXT_WOFF2, host_ext, '扩片')):
        if not os.path.exists(path):
            ok = False
            print('✗', name, '缺失', path)
            continue
        actual = font_chars(path)
        if host_set is None:
            ok = False
            print('✗', name, 'host.html 缺标记区')
        elif actual != host_set:
            ok = False
            print('✗', name, 'range 与字形不一致', f'range {len(host_set)} / 片内 {len(actual)}',
                  f'差 {len(host_set ^ actual)}')
        else:
            print(f'✓ {name} range 与片内字形一致（{len(actual)} 字）')

    # ④ 逐字宽度与全量 TTF 一致（每片 ≥20 字 + 生僻字）
    ttf = TTFont(TTF, lazy=True)
    ttf_hmtx = ttf['hmtx']
    ttf_cmap = ttf.getBestCmap()
    samples = {}
    for label, s in (('hot', hot), ('mid', mid), ('ext', ext)):
        s = sorted(s)
        samples[label] = s[:20] + [c for c in RARE_SAMPLE if c in s][:5]
    width_bad = []
    for path, label in ((HOT_WOFF2, 'hot'), (MID_WOFF2, 'mid'), (EXT_WOFF2, 'ext')):
        if not os.path.exists(path):
            continue
        f = TTFont(path, lazy=True)
        hmtx = f['hmtx']
        cmap = f.getBestCmap()
        for ch in samples[label]:
            cp = ord(ch)
            if cp not in cmap or cp not in ttf_cmap:
                width_bad.append((label, ch, '缺字形'))
                continue
            if hmtx[cmap[cp]][0] != ttf_hmtx[ttf_cmap[cp]][0]:
                width_bad.append((label, ch, '宽度差'))
    if width_bad:
        ok = False
        print('✗ 宽度/字形不一致', width_bad[:10])
    else:
        print('✓ 抽样逐字宽度与全量 TTF 一致（热/中/扩各 ≥20 + 生僻字）')

    print(f'热片 {len(hot)} 字 / 中片 {len(mid)} 字 / 扩片 {len(ext)} 字')
    raise SystemExit(0 if ok else 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--hot', type=int, default=1200, help='热片频次排名 N（默认 1200）')
    ap.add_argument('--check', action='store_true')
    ap.add_argument('--bands', default='', help='逗号分隔 N 档位，只出实测表不写文件')
    args = ap.parse_args()

    if args.bands:
        print(f'{"N":>5} | {"热片 KB":>8} | {"中片 KB":>8} | {"扩片 KB":>8} | {"总 KB":>8} | 覆盖率（hotPct）')
        for n in (int(x) for x in args.bands.split(',')):
            hot, mid, ext = split_sets(n)
            tmp = tempfile.mkdtemp()
            h, m, e = (os.path.join(tmp, 'h.woff2'), os.path.join(tmp, 'm.woff2'), os.path.join(tmp, 'e.woff2'))
            subset(hot, h); subset(mid, m); subset(ext, e)
            cov = coverage_report(hot, mid, ext)
            cov_txt = ' / '.join(f"{r['set']} {r['hotPct']*100:.1f}%" for r in cov)
            print(f'{n:>5} | {os.path.getsize(h)/1024:>8.1f} | {os.path.getsize(m)/1024:>8.1f} | '
                  f'{os.path.getsize(e)/1024:>8.1f} | {(os.path.getsize(h)+os.path.getsize(m)+os.path.getsize(e))/1024:>8.1f} | {cov_txt}')
        return

    if args.check:
        check(args.hot)
        return

    hot, mid, ext = split_sets(args.hot)
    subset(hot, HOT_WOFF2)
    subset(mid, MID_WOFF2)
    subset(ext, EXT_WOFF2)
    patch_host(css_ranges(mid), css_ranges(ext))
    print(f'热片 top-{args.hot} {len(hot)} 字 → {round(os.path.getsize(HOT_WOFF2)/1024, 1)} KB')
    print(f'中片 {len(mid)} 字 → {round(os.path.getsize(MID_WOFF2)/1024, 1)} KB')
    print(f'扩片 {len(ext)} 字 → {round(os.path.getsize(EXT_WOFF2)/1024, 1)} KB')
    print('range 段数：中', len(ranges_of(mid)), '/ 扩', len(ranges_of(ext)), '· host.html 已回写')


if __name__ == '__main__':
    main()
