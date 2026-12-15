import { errorPayload } from './errors.mjs'
import { computeHeatmap } from './heatmap.mjs'

self.onmessage = ({ data: { before, after, uncertain } }) => {
  try {
    const map = computeHeatmap(before, after, { uncertain })
    const buffers = [...map.before, ...map.after].filter(Boolean).map(a => a.buffer)
    self.postMessage({ map }, buffers)
  } catch (error) {
    self.postMessage(errorPayload(error))
  }
}
