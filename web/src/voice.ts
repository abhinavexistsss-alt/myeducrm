let worker: Worker | null = null
export async function transcribe(blob: Blob, say: (t: string) => void): Promise<string> {
  if (blob.size > 60e6) throw new Error('This recording is too large. Use one under 60 MB.')
  let sound: AudioBuffer
  try { sound = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer()) } catch { throw new Error('This file has no sound that the browser can read. Try MP3, M4A or WAV.') }
  if (sound.duration > 1200) throw new Error('This recording is longer than 20 minutes. Upload a shorter part.')
  const mono = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * 16000)), 16000), src = mono.createBufferSource(); src.buffer = sound; src.connect(mono.destination); src.start()
  const pcm = (await mono.startRendering()).getChannelData(0)
  if (pcm.reduce((m, x) => Math.max(m, Math.abs(x)), 0) < 0.004) return ''
  worker ??= new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' })
  return new Promise((ok, no) => {
    worker!.onmessage = (e) => { if (e.data.say) say(e.data.say); else if (e.data.error) { console.warn('Speech model:', e.data.error); no(new Error('The speech model could not start. Check your connection, or type the note.')) } else ok(e.data.text) }
    worker!.onerror = () => { worker?.terminate(); worker = null; no(new Error('The speech model stopped. Type the note instead.')) }
    worker!.postMessage(pcm, [pcm.buffer])
  })
}
export async function record() {
  let mic: MediaStream
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { throw new Error('The microphone is not available. Allow it for this site, or type the note.') }
  const rec = new MediaRecorder(mic), parts: Blob[] = []; rec.ondataavailable = (e) => parts.push(e.data); rec.start()
  const done = new Promise<Blob>((ok) => { rec.onstop = () => { mic.getTracks().forEach((t) => t.stop()); ok(new Blob(parts, { type: rec.mimeType })) } }), t = setTimeout(() => rec.state === 'recording' && rec.stop(), 20 * 60_000)
  return { done, stop: () => { clearTimeout(t); if (rec.state === 'recording') rec.stop() } }
}
