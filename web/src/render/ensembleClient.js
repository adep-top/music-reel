import { ENSEMBLE_VERSION } from './ensembleLives.js'
import { fetchAudioBytes } from '../mediaSource.js'

export function validEnsembleAnalysis(a, grid) {
  const unit = n => Number.isFinite(n) && n >= 0 && n <= 1
  const pair = v => Array.isArray(v) && v.length === 2
  return a?.version === ENSEMBLE_VERSION && Array.isArray(a.events) && a.events.length === grid.length &&
    a.events.every((e, i) => e?.eventId === 'o' + i && e.sourceIndex === i && e.tMs === Math.round(grid[i].t * 1000) &&
      e.strength === grid[i].s && unit(e.strength) && unit(e.confidence) &&
      ['lead', 'backing'].includes(e.trackId) && pair(e.roleScores) && e.roleScores.every(unit)) &&
    pair(a.spans) && a.spans.every(list => Array.isArray(list) && list.every((s, i) =>
      Number.isSafeInteger(s?.startMs) && s.startMs >= (i ? list[i-1].endMs : 0) &&
      Number.isSafeInteger(s.endMs) && s.endMs > s.startMs)) &&
    pair(a.envelope) && a.envelope.every(v => Array.isArray(v) && v.length > 0 &&
      v.length === a.envelope[0].length && v.every(n => Number.isInteger(n) && n >= 0 && n <= 100))
}

// Hardware sample rates change the FFT bin spacing and can reassign a phrase.
// Use the same mono analysis rate as the offline reference on every device.
export function decodeEnsembleAudio(bytes, Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext) {
  if (!Offline) throw Error('浏览器不支持离线音频解码')
  return new Offline(1, 1, 44100).decodeAudioData(bytes)
}

export async function loadEnsemble(song, identity, beats, signal) {
  if (beats.uniformFallback || !beats.grid.length) throw Error('可用起音不足')
  const key = ['mr-ensemble', ENSEMBLE_VERSION, identity.audioId, identity.onsetKey].join(':')
  try {
    const a = JSON.parse(localStorage.getItem(key))
    if (validEnsembleAnalysis(a, beats.grid)) return { analysis: a, source: 'cache' }
  } catch { /* Cache is optional. */ }
  const buf = await decodeEnsembleAudio(await fetchAudioBytes(song))
  if (signal.aborted) throw Error('分析已取消')
  const pcm = new Float32Array(buf.length)
  for (let k = 0; k < buf.numberOfChannels; k++) {
    const src = buf.getChannelData(k)
    for (let i = 0; i < src.length; i++) pcm[i] += src[i] / buf.numberOfChannels
  }
  const worker = new Worker(new URL('./ensemble.worker.js', import.meta.url), { type: 'module' })
  let timer, abort
  try {
    const analysis = await new Promise((resolve, reject) => {
      abort = () => reject(Error('分析已取消'))
      signal.addEventListener('abort', abort)
      timer = setTimeout(() => reject(Error('声部分析超时')), 45000)
      worker.onerror = () => reject(Error('本地分析线程无法启动'))
      worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.result)
      worker.postMessage({ pcm, sr: buf.sampleRate, grid: beats.grid }, [pcm.buffer])
    })
    if (!validEnsembleAnalysis(analysis, beats.grid)) throw Error('声部分析数据不完整')
    try { localStorage.setItem(key, JSON.stringify(analysis)) } catch { /* Private browsing. */ }
    return { analysis, source: 'worker' }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    worker.terminate()
  }
}
