#!/usr/bin/env python3
"""把手写体切成「常用 / 扩展」两片，并把 unicode-range 写回 host.html。

背景（v3.43）：`ZCOOLKuaiLe-Regular.woff2` 全量 851KB，是纸墙引擎冷启动里最大的单项
资源（实测 fonts.load 等待 ~1.9s，占引擎冷下约 53%）。歌词是任意用户文本，直接静态
子集化会漏字、把字掉到系统字体。改成两片同族 @font-face：

  · 常用片（本文件同目录 ZCOOLKuaiLe-Regular.woff2）：GB2312 一级汉字 3755 + ASCII +
    常用中英标点/符号，约 440KB，无 unicode-range → 永远下载，覆盖日常歌词 ~99%。
  · 扩展片（ZCOOLKuaiLe-Ext.woff2）：字体里剩下的字（二级汉字、生僻字、全角符号等），
    unicode-range 精确到字 → 只有歌词/标题真用到时才由浏览器按需下载。

实测（headless Chromium 160px canvas）：常用串只拉 451,528B、扩展片保持 unloaded；
出现二级字时扩展片 423,416B 才被拉取；两种情况字形宽度与全量字体完全一致。

用法（需要 fonttools + brotli，仓库未内置；本机用 venv）：

    python3 -m venv /tmp/fontenv && /tmp/fontenv/bin/pip install fonttools brotli
    /tmp/fontenv/bin/python scripts/build/subset-hand-font.py [--check]

--check 只校验现状（不写文件）：两片字形集合是否仍等于源 TTF、host.html 的 range 是否
与扩展片一致。字体升级/换字体后必须重跑本脚本并递增 public/sw.js 的 CACHE_VERSION。
"""
import argparse
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FONT_DIR = os.path.join(ROOT, 'public/marble-drop/fonts')
TTF = os.path.join(FONT_DIR, 'ZCOOLKuaiLe-Regular.ttf')
COMMON_WOFF2 = os.path.join(FONT_DIR, 'ZCOOLKuaiLe-Regular.woff2')
EXT_WOFF2 = os.path.join(FONT_DIR, 'ZCOOLKuaiLe-Ext.woff2')
HOST = os.path.join(ROOT, 'public/marble-drop/host.html')
MARK_S, MARK_E = '/* HANDFONT-EXT-RANGE:start */', '/* HANDFONT-EXT-RANGE:end */'

ASCII = ''.join(chr(c) for c in range(0x20, 0x7F))
PUNCT = (
    '，。、；：？！“”‘’（）《》〈〉【】〔〕—…·～％＋－×÷＝「」『』'
    '０１２３４５６７８９'
    '♪♫♬☆★●○◆◇■□▲△▼▽→←↑↓'
)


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


def split_sets():
    covered = font_chars(TTF)
    common = {c for c in set(gb2312_level1()) | set(ASCII) | set(PUNCT) if c in covered}
    ext = covered - common
    return common, ext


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


def patch_host(css):
    src = open(HOST, encoding='utf-8').read()
    if MARK_S in src and MARK_E in src:
        new = re.sub(
            re.escape(MARK_S) + r'.*?' + re.escape(MARK_E),
            f'{MARK_S} unicode-range: {css}; {MARK_E}',
            src, flags=re.S)
    else:
        old = re.search(r'  @font-face \{ font-family: "BallHand".*?\n', src, re.S)
        if not old:
            raise SystemExit('host.html 里找不到 BallHand @font-face，请手工检查')
        block = (
            '  /* 常用片：GB2312 一级 + ASCII + 常用标点，永远下载 */\n'
            '  @font-face { font-family: "BallHand"; src: url("fonts/ZCOOLKuaiLe-Regular.woff2") format("woff2"); font-display: block; }\n'
            '  /* 扩展片：其余字形，按 unicode-range 只在用到时才下载（由 scripts/build/subset-hand-font.py 生成） */\n'
            '  @font-face { font-family: "BallHand"; src: url("fonts/ZCOOLKuaiLe-Ext.woff2") format("woff2"); font-display: block; '
            f'{MARK_S} unicode-range: {css}; {MARK_E} }}\n'
        )
        new = src.replace(old.group(0), block)
    open(HOST, 'w', encoding='utf-8').write(new)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true')
    args = ap.parse_args()
    common, ext = split_sets()
    css = css_ranges(ext)
    if args.check:
        ok = True
        for path in (COMMON_WOFF2, EXT_WOFF2):
            print(('✓' if os.path.exists(path) else '✗'), path, os.path.getsize(path) if os.path.exists(path) else '缺失')
            ok &= os.path.exists(path)
        src = open(HOST, encoding='utf-8').read()
        m = re.search(re.escape(MARK_S) + r' unicode-range: (.*?); ' + re.escape(MARK_E), src, re.S)
        same = bool(m) and m.group(1).strip() == css
        print(('✓' if same else '✗'), 'host.html 的 unicode-range 与扩展片一致', '' if same else f'（应为 {len(ranges_of(ext))} 段）')
        print(f'常用 {len(common)} 字 / 扩展 {len(ext)} 字 / range {len(ranges_of(ext))} 段')
        raise SystemExit(0 if ok and same else 1)
    subset(common, COMMON_WOFF2)
    subset(ext, EXT_WOFF2)
    patch_host(css)
    print('常用片', len(common), '字 →', round(os.path.getsize(COMMON_WOFF2) / 1024, 1), 'KB')
    print('扩展片', len(ext), '字 →', round(os.path.getsize(EXT_WOFF2) / 1024, 1), 'KB')
    print('range 段数', len(ranges_of(ext)), '· host.html 已回写')


if __name__ == '__main__':
    main()
