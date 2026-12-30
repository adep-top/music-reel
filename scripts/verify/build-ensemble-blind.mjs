// Produce independent offline listening sheets without exposing any
// automatic attribution, confidence, activity masks or other review.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'
import { audioFixture } from './ensemble-fixture.mjs'
import { reviewSheet } from './ensemble-labels.js'

const file=process.argv[2] || process.env.ENSEMBLE_HX
if(!file || !/\.mp3$/i.test(file)) throw Error('需要本地 MP3 路径')
const opts=audioFixture(file,{peaks:18000})
if (!opts.analysis.events.length) throw Error('没有可供评审的起音')
const audio=readFileSync(file).toString('base64')
const template=readFileSync(new URL('./ensemble-blind.html',import.meta.url),'utf8')
mkdirSync('output/ensemble',{recursive:true})
for (const reviewer of ['A','B']) {
  const data={sheet:reviewSheet(opts,reviewer),waveform:opts.waveform,audio}
  const js=await build({entryPoints:['scripts/verify/ensemble-blind.js'],bundle:true,write:false,minify:true,
    define:{__FIXTURE__:JSON.stringify(data)}})
  const html=template.replaceAll('__SEAT__',reviewer).replace('/*ENTRY*/',()=>js.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'))
  const path='output/ensemble/blind-'+reviewer+'.html'
  writeFileSync(path,html)
  console.log(path, Object.keys(data.sheet.times).length,'起音，含本地原曲')
}
