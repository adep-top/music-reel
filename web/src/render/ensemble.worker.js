import { analyzeEnsemble } from './analyzeEnsemble.js'
self.onmessage = ({ data }) => {
  try { self.postMessage({ result: analyzeEnsemble(data.pcm, data.sr, data.grid) }) }
  catch (err) { self.postMessage({ error: err.message }) }
}
