#!/usr/bin/env python3
"""生成手写体三片切分所用的中文频次表（派生结果，原始语料不入库）。

背景（v3.52 / P2-36③）：现有常用片 451,744B（GB2312 一级 3755 + ASCII + 标点）
仍是纸墙引擎冷启动第二大项。要在「一个字形都不掉系统字体」的前提下再切一片
超高频热片，热片/次高频片的划分必须有真实频次依据，不能按 GB2312 顺序或笔画数
冒充频次。

可达性记录（2026-12-22 实测）：
  · Jun Da《现代汉语单字频率列表》不可达：
    `curl -s -o /dev/null -w "%{http_code}" --max-time 8 "https://lingua.mtsu.edu/chinese-computing/statistics/char/download.php?Which=MO"`
    → http=000（curl exit 60，SSL 校验失败 / 连接不可达），故未采用。
  · PyPI 可达（200）：用 `wordfreq` 在临时 venv 内自算，依赖不进仓库。

频次口径：
  · wordfreq `get_frequency_dict('zh')` 每个 token 按字符累加——单字频次 = 含该字
    token 的频次之和；CJK 范围 U+4E00–U+9FFF；降序排列，`cumPct` 为累计频次占全部
    CJK 字频之和的比例。
  · 交叉校验：jieba `dict.txt` 词频按字累加，与 wordfreq 取 top-2000 算重叠率与
    Spearman 秩相关；另扫仓库内中文语料（docs/*.md、web/src/**/*.{js,vue,ts}）
    算 top-2000 重叠率，证明「按频次切」不是单源噪声。

产物：`scripts/build/data/zhfreq-wordfreq.json`（只存派生结果：rank / 频次 / 累计占比）。
用法（venv 需装 wordfreq jieba；fonttools 仅 subset 脚本用）：

    python3 -m venv /tmp/wfenv && /tmp/wfenv/bin/pip install wordfreq jieba
    /tmp/wfenv/bin/python scripts/build/gen-hand-freq.py
"""
import hashlib
import json
import os
import re
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA_DIR = os.path.join(ROOT, 'scripts/build/data')
OUT = os.path.join(DATA_DIR, 'zhfreq-wordfreq.json')

CJK = re.compile(r'[一-鿿]')
TOP_N = 5000
CROSS_N = 2000

REPO_SCAN_DIRS = [
    os.path.join(ROOT, 'docs'),
    os.path.join(ROOT, 'web/src'),
]
REPO_EXTS = ('.md', '.js', '.vue', '.ts')


def cjk_chars(text):
    return CJK.findall(text)


def load_wordfreq():
    from wordfreq import get_frequency_dict
    freq = {}
    for token, w in get_frequency_dict('zh').items():
        for ch in set(cjk_chars(token)):
            freq[ch] = freq.get(ch, 0.0) + w
    return freq


def load_jieba():
    import jieba
    dict_path = os.path.join(os.path.dirname(jieba.__file__), 'dict.txt')
    freq = {}
    with open(dict_path, encoding='utf-8') as fh:
        for line in fh:
            parts = line.split()
            if len(parts) < 2:
                continue
            word, w = parts[0], float(parts[1])
            for ch in set(cjk_chars(word)):
                freq[ch] = freq.get(ch, 0.0) + w
    return freq, jieba.__version__


def load_repo_corpus():
    freq = {}
    files = 0
    for base in REPO_SCAN_DIRS:
        for dirpath, _, names in os.walk(base):
            for name in names:
                if not name.endswith(REPO_EXTS):
                    continue
                path = os.path.join(dirpath, name)
                try:
                    text = open(path, encoding='utf-8').read()
                except (UnicodeDecodeError, OSError):
                    continue
                files += 1
                for ch in cjk_chars(text):
                    freq[ch] = freq.get(ch, 0.0) + 1.0
    return freq, files


def rank_list(freq):
    return sorted(freq.items(), key=lambda kv: (-kv[1], kv[0]))


def spearman(a_rank, b_rank, common):
    """对两表共有字符算 Spearman 秩相关；缺失按 -inf 处理。"""
    if len(common) < 2:
        return None
    dx = [a_rank[ch] for ch in common]
    dy = [b_rank[ch] for ch in common]
    n = len(common)
    mx, my = sum(dx) / n, sum(dy) / n
    num = sum((x - mx) * (y - my) for x, y in zip(dx, dy))
    vx = sum((x - mx) ** 2 for x in dx) ** 0.5
    vy = sum((y - my) ** 2 for y in dy) ** 0.5
    if vx == 0 or vy == 0:
        return None
    return round(num / (vx * vy), 4)


def rank_map(ranked):
    return {ch: i + 1 for i, (ch, _) in enumerate(ranked)}


def main():
    wf = load_wordfreq()
    jb, jb_ver = load_jieba()
    repo, repo_files = load_repo_corpus()

    wf_ranked = rank_list(wf)[:TOP_N]
    total = sum(wf.values())
    chars = []
    cum = 0.0
    for i, (ch, f) in enumerate(wf_ranked, 1):
        cum += f
        chars.append({'ch': ch, 'rank': i, 'freq': round(f, 8),
                      'cumPct': round(cum / total, 6)})

    payload = json.dumps(chars, ensure_ascii=False, separators=(',', ':'))
    sha = hashlib.sha256(payload.encode('utf-8')).hexdigest()

    # 交叉校验：top-N 重叠率 + Spearman
    def cross(other):
        o_ranked = rank_list(other)[:CROSS_N]
        o_map = rank_map(o_ranked)
        wf_map = rank_map(wf_ranked[:CROSS_N])
        common = [ch for ch in wf_map if ch in o_map]
        overlap = round(len(common) / CROSS_N, 4)
        rho = spearman(wf_map, o_map, common)
        return {'topN': CROSS_N, 'overlap': overlap, 'spearman': rho,
                'commonChars': len(common)}

    crosscheck = {
        'jieba': {'version': jb_ver, **cross(jb)},
        'repo': {'files': repo_files, **cross(repo)},
    }

    out = {
        'meta': {
            'purpose': '手写体三片切分的频次依据（派生结果，原始语料不入库）',
            'generatedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'source': 'wordfreq',
            'wordfreqVersion': '3.1.1',
            'wordfreqLicense': '代码 Apache-2.0；内置频次语料派生自 OpenSubtitles / Wikipedia 等，CC-BY-SA 4.0',
            'sourceUrl': 'https://github.com/rspeer/wordfreq',
            'pypi': 'https://pypi.org/project/wordfreq/',
            'method': 'wordfreq.get_frequency_dict("zh") 每个 token 按字符累加频次（单字频次 = 含该字 token 的频次之和），CJK U+4E00–U+9FFF，降序；cumPct = 累计频次 / 全部 CJK 字频之和',
            'charSet': 'U+4E00–U+9FFF',
            'payloadSha256': sha,
            'junDaRejected': {
                'reason': '不可达（2026-12-22 实测 http=000，curl exit 60），未采用',
                'command': 'curl -s -o /dev/null -w "%{http_code}" --max-time 8 "https://lingua.mtsu.edu/chinese-computing/statistics/char/download.php?Which=MO"',
            },
        },
        'chars': chars,
        'crosscheck': crosscheck,
    }

    os.makedirs(DATA_DIR, exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)

    print(f'写 {OUT}（{len(chars)} 字，{os.path.getsize(OUT) / 1024:.1f} KB）')
    print(f'交叉校验 jieba：{crosscheck["jieba"]}')
    print(f'交叉校验 repo（{repo_files} 文件）：{crosscheck["repo"]}')
    print(f'前 20 字：{"".join(c["ch"] for c in chars[:20])}')
    print(f'累计占比 rank 800/1200/1600：'
          f'{chars[799]["cumPct"]:.4f} / {chars[1199]["cumPct"]:.4f} / {chars[1599]["cumPct"]:.4f}')


if __name__ == '__main__':
    main()
