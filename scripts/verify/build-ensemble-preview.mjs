// Portable fixture with the actual stage, no API, song, external assets or user data.
import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { stageFixture, scoreFixture } from './ensemble-fixture.mjs'
import { serialize } from '../../public/marble-drop/js/level.js'

const { lv, ensemble } = await stageFixture(scoreFixture())
const vendor = resolve('public/marble-drop/vendor')
const bundle = await build({
  entryPoints: ['scripts/verify/ensemble-preview.js'], bundle: true, write: false, minify: true,
  alias: { 'three/addons': vendor + '/addons', three: vendor + '/three.module.min.js' },
  define: { __LEVEL__: serialize(lv), __SCORE__: JSON.stringify(ensemble) },
})
const read = p => readFileSync(p, 'utf8')
const html = read('scripts/verify/ensemble-preview.html')
const license = read(vendor + '/THREE-LICENSE') + '\n' + read('public/marble-drop/LICENSE-marble-drop-mv.txt')
mkdirSync('output/ensemble', { recursive: true })
writeFileSync('output/ensemble/preview.html', html.replace('<!-- stage -->', () =>
  '<!--\n' + license + '\n-->\n<script>' + bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script>'))
