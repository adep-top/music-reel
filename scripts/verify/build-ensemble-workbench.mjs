// Offline integration fixture. Only replace asset transport. Keep Drop.vue,
// the SFC compiler, Worker, seed picker and renderer. The embedded viewer
// forbids iframe DOM access, so run the real host in a detached canvas.
import { build as vite } from 'vite'
import vue from '@vitejs/plugin-vue'
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { localSong } from './ensemble-song.mjs'
import { sceneScore } from './ensemble-fixture.mjs'

const read = p => readFileSync(p,'utf8')
const inline = s => s.replace(/<\/script/gi, '<\\/script')
const root = resolve('public/marble-drop')
const script = read(root+'/host.html').split('<script type="module">')[1].split('</script>')[0]
const host = await build({
  stdin:{ contents:script, resolveDir:root }, format:'iife', bundle:true, write:false, minify:true,
  alias:{'three/addons':root+'/vendor/addons', three:root+'/vendor/three.module.min.js'},
})
const demo = process.argv.includes('--demo')
const song = demo ? demoAssets() : process.argv[2] ? localSong(process.argv[2],root,host.outputFiles[0].text) : null
// Sandboxed previews without iframe DOM access run the same host on a detached canvas.
function demoAssets() {
  const readAsset = file => readFileSync(root+'/'+file).toString('base64')
  const assets = {}, themes = {}
  const index = JSON.parse(read(root+'/icons/index.json'))
  for (const name of ['night','dream','food','toys','spring','autumn','winter','sea']) {
    const pack = 'icons/_pack/'+name
    if (!index.themes[name]) continue
    themes[name] = index.themes[name]
    assets[pack+'.json'] = JSON.parse(read(root+'/'+pack+'.json'))
    assets[pack+'.bin'] = readAsset(pack+'.bin')
  }
  return { demo:true, id:'demo-duet', index:{themes}, assets, audio:readAsset('../assets/audio/piano-slow-fast.m4a') }
}
const detached = song && (demo || process.argv.includes('--detached'))
if (detached) delete song.frame
const hostBody = host.outputFiles[0].text
  .replace('document.getElementById("stage")','document.createElement("canvas")')
  .replaceAll('window.__host','fixture.__host')
  .replaceAll('window.__debugLevel','fixture.__debugLevel')
if (!hostBody.includes('fixture.__host') || !hostBody.includes('fixture.__debugLevel')) throw Error('host 未挂载')
const worker = await build({entryPoints:['web/src/render/ensemble.worker.js'],bundle:true,write:false,minify:true})
const result = await vite({
  configFile:false, publicDir:false, envFile:false, logLevel:'error',
  plugins:[{
    name:'ensemble-fixture', enforce:'pre',
    transform(src,id) {
      if (id.endsWith('/render/marbleDrop.js')) {
        if (song && !detached) return src.replace('iframe.src = HOST_SRC','iframe.srcdoc = window.songFrame')
        const start = src.indexOf('    const iframe =')
        const end = src.indexOf('  get canvas()',start)
        if (start < 0 || end < 0) throw Error('DropStage.create 未找到')
        return src.slice(0,start)+`
          const fixture = {};
          ${hostBody}
          const host = fixture.__host
          await host.build({plan,beats,lyrics,manifest,pics,w,h,shadowSize,stickerAll,profile})
          window.fixtureLevel = fixture.__debugLevel
          window.fixtureHost = host
          return new DropStage(host.canvas, fixture, host, {w,h,shadowSize})
        }
        `+src.slice(end)
      }
      if (id.endsWith('/render/ensembleClient.js')) return src.replace("new URL('./ensemble.worker.js', import.meta.url), { type: 'module' }",
        () => 'URL.createObjectURL(new Blob(['+JSON.stringify(worker.outputFiles[0].text)+'],{type:"text/javascript"}))')
    },
  },vue()],
  define:{ __SONG__:JSON.stringify(song), 'process.env.NODE_ENV':'"production"', __SCORE__:JSON.stringify([...sceneScore, ...Array.from({ length: 50 }, (_, i) =>
    ({trackId:'lead', tMs:10000+i*400, endMs:10400+i*400}))]), __ENGINE__:JSON.stringify(read(root+'/js/level.js')) },
  build:{ write:false, target:'es2022', lib:{entry:resolve('scripts/verify/ensemble-workbench.js'),formats:['iife'],name:'TestDrop'},
    rollupOptions:{output:{inlineDynamicImports:true}} },
})
const out = result[0].output
const licenses = read(root+'/vendor/THREE-LICENSE')+'\n'+read(root+'/LICENSE-marble-drop-mv.txt')
mkdirSync('output/ensemble',{recursive:true})
const target = demo ? 'output/ensemble/moonlight.html' : detached ? 'output/ensemble/isolated.html' : song ? 'output/ensemble/song.html' : 'output/ensemble/workbench.html'
const controls = song && !demo ? `<p>${detached ? '隔离画布' : '内嵌舞台'} · 原声、测试字幕与星轨漫游贴纸。此页含原音频，仅供本机验收。</p>
<button id="measure">双球实测 30 秒</button><button id="full">导出整曲 MP4</button>
<a style="color:#9eead3" id="timing" download="ensemble-timing.json" hidden>下载本机性能报告</a><p id="metrics"></p><p id="result"></p>` : ''
writeFileSync(target,`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>动态合奏 · ${demo ? '月光落在旧窗台' : song ? '星夜整曲复验' : '工作台复验'}</title>
<!--${licenses}
${song ? read(root+'/fonts/OFL.txt') : ''}-->
<style>${demo ? read(root+'/host.html').split('<style>')[1].split('html, body')[0].replace(/url\("(fonts\/[\w.-]+)"\)/g,(_,f)=>'url("data:font/woff2;base64,'+readFileSync(root+'/'+f).toString('base64')+'")') : ''}
${out.find(x=>x.fileName.endsWith('.css')).source}
#checks{position:relative;background:#272539;color:#eeeafa;padding:12px 4vw;z-index:1;font:14px/1.65 system-ui}
#checks button{background:#ddd5ff;color:#271949;border-radius:8px;padding:7px 10px;margin:3px}
#checks button:disabled{opacity:.5}#checks p{margin:4px 0}#steps{font-size:13px;color:#9eead3;overflow-wrap:anywhere}
</style>
${demo ? '<div style="text-align:center;color:#bfb9cf;font:12px/2.6 system-ui">本机预览 · 导出仅供下载，不上传到作品库</div>' : ''}
<section id="checks" ${demo ? 'hidden' : ''}><strong>动态合奏 · 离线工作台复验</strong>
${controls}<div ${song ? 'hidden' : ''}><p>使用 30 秒合成信号，与线上作品库隔离。请先检查改派，再导入测试表并核对编排。成片仅在本机编码，不会上传。</p>
<button id="test">检查改派与保存</button><button id="score">导入三十秒测试表</button>
<button id="check">核对已存编排</button><button id="encode">验证两种导出</button>
</div><p id="storage" role="status"></p><p id="steps" role="status">正在加载工作台…</p></section>
<div id="app" class="page"></div><script>
window.addEventListener('error', e => document.querySelector('#steps').textContent = '加载错误 · ' + e.message)
window.addEventListener('unhandledrejection', e => document.querySelector('#steps').textContent = '异步错误 · ' + e.reason)
</script><script>${inline(out.find(x=>x.type==='chunk').code)}</script></html>`)

console.log(target)
