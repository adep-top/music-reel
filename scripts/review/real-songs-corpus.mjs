// 真实歌曲语料（P0 经典模式质量回归）——10 首，覆盖 慢歌 / 快歌 / 长句 / 纯音乐。
// 音频来源：mdn/webaudio-examples（CC0-1.0，见 samples/rhythm/SOURCES.md）+ 内置 piano-slow-fast.m4a。
// audioSrc 以 /assets/ 开头为已入库静态资源；否则为 samples/rhythm 相对路径，跑帧脚本会临时拷进 public 供 dev server 服务。
// lyrics 为 null 表示纯音乐（lyricsOff）；lines 按句给出 {startMs, text}，由 spreadLines 按曲长均匀摊开，引擎再按拍点吸附。

const L = (texts, durSec, opts = {}) => {
  const first = opts.firstMs ?? 600
  const tail = opts.tailMs ?? 2600
  const n = texts.length
  const usable = Math.max(1, durSec * 1000 - first - tail)
  return texts.map((text, i) => ({
    startMs: Math.round(first + (n === 1 ? 0 : (usable * i) / (n - 1))),
    text,
  }))
}

// 慢歌抒情（内置 30s 钢琴）
const SLOW_LINES = ['月光落在旧窗台', '风把思念轻轻吹来', '夜色慢慢白', '雨滴敲窗']
// 慢歌 6 句（第 2 句原 10 字落在快段被护栏拦，语料收敛为 5 字以落在承诺支持域内；快段长句拦截另见 leadguitar-longline 已知边界）
const SLOW6 = ['星河垂落屋檐下', '旧磁带转了', '影子贴着墙慢慢走远', '你的名字在风里发烫', '秋天把叶子写成了信', '我们隔着一条街失眠']
// 中速长句（单句 ≤20 字硬上限；第 2 句原 21 字超上限，收敛为 20 字）
const LONG_MID = ['长句测试长到接近句长上限二十个字的这一行', '第二行长句继续压满十九字检验按拍落位换行', '特快节奏里长句的表现是这一次回归的重点', '末尾长句收在曲尾看读完整句需要多久']
// 中快长句
const LONG_FAST = ['快歌加长句十八字看球和字是否都能跟上节拍', '这一行同样十九字验证密集拍点的长句可读性', '连续两句长句检验镜头在长句段的稳定性', '最后一句长句收束看尾段是否不掉字不遮球']
// 快歌 8 句
const FAST8 = ['街灯亮起', '影子拉直', '鼓点追上心跳', '车流在摇晃', '霓虹在闪', '风在转弯', '我们踩着拍子', '跑进夜里']
// 密集短句 12 句
const DENSE12 = ['哒', '哒哒', '灯', '门', '铃', '敲三下', '风', '过巷', '雨', '过窗', '车', '追光']

export const REAL_CORPUS = [
  {
    key: 'piano-slow-lyric',
    label: '慢歌·抒情 30s',
    category: '慢歌',
    audioSrc: '/assets/audio/piano-slow-fast.m4a',
    lyrics: L(SLOW_LINES, 30),
    sampleSec: 30,
  },
  {
    key: 'viper-instr',
    label: '纯音乐·慢 41s',
    category: '纯音乐',
    audioSrc: 'samples/rhythm/mdn-viper.mp3',
    lyrics: null,
  },
  {
    key: 'viper-lyric',
    label: '慢歌·歌词 41s',
    category: '慢歌',
    audioSrc: 'samples/rhythm/mdn-viper.mp3',
    lyrics: L(SLOW6, 40.9),
  },
  {
    key: 'outfoxing-instr',
    label: '纯音乐·中速 97s',
    category: '纯音乐',
    audioSrc: 'samples/rhythm/mdn-outfoxing.mp3',
    lyrics: null,
  },
  {
    key: 'outfoxing-longline',
    label: '长句·中速 97s',
    category: '长句',
    audioSrc: 'samples/rhythm/mdn-outfoxing.mp3',
    lyrics: L(LONG_MID, 97.4),
  },
  {
    key: 'drums-instr',
    label: '纯音乐·快 83s',
    category: '纯音乐',
    audioSrc: 'samples/rhythm/mdn-multitrack-drums.mp3',
    lyrics: null,
  },
  {
    key: 'drums-lyric',
    label: '快歌·歌词 83s',
    category: '快歌',
    audioSrc: 'samples/rhythm/mdn-multitrack-drums.mp3',
    lyrics: L(FAST8, 83.3),
  },
  {
    key: 'bass-lyric',
    label: '快歌·歌词(贝斯) 80s',
    category: '快歌',
    audioSrc: 'samples/rhythm/mdn-multitrack-bass.mp3',
    lyrics: L(FAST8, 80.3),
  },
  {
    key: 'horns-dense',
    label: '快歌·密集短句 83s',
    category: '快歌/密集',
    audioSrc: 'samples/rhythm/mdn-multitrack-horns.mp3',
    lyrics: L(DENSE12, 83.3),
  },
  {
    key: 'leadguitar-longline',
    label: '长句·中快 83s',
    category: '长句',
    audioSrc: 'samples/rhythm/mdn-multitrack-leadguitar.mp3',
    lyrics: L(LONG_FAST, 83.3),
  },
]
