// Local-only fixture. Build on explicit request only, never put audio in site/.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { audioFixture } from './ensemble-fixture.mjs'

export function localSong(path, root, host) {
  if (!/\.mp3$/i.test(path)) throw Error('请传入本地 MP3')
  const { durationMs, rhythm, analysis } = audioFixture(path)
  const audio = readFileSync(path)
  const id = 'local-' + createHash('sha256').update(audio).digest('hex').slice(0,20)
  const read = file => readFileSync(root+'/'+file)
  const index = JSON.parse(read('icons/index.json'))
  const pack = 'icons/_pack/dream'
  const assets = {
    [pack+'.json']: JSON.parse(read(pack+'.json')),
    [pack+'.bin']: read(pack+'.bin').toString('base64'),
  }
  const html = read('host.html').toString().split('<link rel="preload"')[0]
    .replace(/url\("(fonts\/[\w.-]+)"\)/g,(_,f)=>'url("data:font/woff2;base64,'+read(f).toString('base64')+'")')
  const frame = html + '</head><body><canvas id="stage"></canvas><script>window.fetch=parent.fetch;'
    + host.replace(/<\/script/gi,'<\\/script') + '</script></body></html>'
  // These original captions stress the lyric renderer. They are independent
  // of the audio and do not participate in role assignment.
  const captions = ['风把窗帘吹成帆','屋里有了海','一颗星落在手心','我听见远方','夜色沿屋檐流淌','细小的光在回响',
    '再等一阵风','门外有脚步','我们循着微光','慢慢走回家','天快亮了']
  const lines = captions.map((text,i)=>({startMs:1800+i*8200,text})).filter(l=>l.startMs<durationMs-1500)
  return { id, durationMs, rhythm, reference:analysis.events.map(e=>e.trackId), lines, frame, assets, index:{themes:{dream:index.themes.dream}}, audio:audio.toString('base64') }
}
