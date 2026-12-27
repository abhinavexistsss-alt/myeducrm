/** Whisper runs inside this worker. It fetches model files once; the recording itself is never sent anywhere. */
import { env, pipeline } from '@huggingface/transformers'
import wasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'
import mjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
env.allowLocalModels = false
env.useWasmCache = false // Its cache runs scripts from blob addresses, which the site's security policy refuses.
env.backends.onnx.wasm!.wasmPaths = { wasm: new URL(wasm, self.location.origin).href, mjs: new URL(mjs, self.location.origin).href }
env.backends.onnx.wasm!.numThreads = 1
let ready: Promise<any> | null = null
self.onmessage = async (e: MessageEvent<Float32Array>) => {
  try {
    const files = new Map<string, [number, number]>()
    ready ??= pipeline('automatic-speech-recognition', 'onnx-community/whisper-base', { dtype: 'q8', device: 'wasm', progress_callback: (p: any) => { if (p.status !== 'progress') return; files.set(p.file, [p.loaded, p.total]); let a = 0, b = 0; for (const [x, y] of files.values()) { a += x; b += y } if (b > 2e7) self.postMessage({ say: `Getting the speech model, once only: ${Math.round((a / b) * 100)}%` }) } })
    const run = await ready; self.postMessage({ say: 'Turning speech into text on this computer' })
    const out = await run(e.data, { language: 'en', task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 })
    self.postMessage({ text: String(out.text).trim() })
  } catch (x) { ready = null; self.postMessage({ error: (x as Error).message }) }
}
