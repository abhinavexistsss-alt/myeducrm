/** The models EduCRM offers. Sizes are the download sizes on Ollama's own pages. Only these can be installed or removed from the setup page. */
export const MODELS: { name: string; label: string; size: string; memory: string; licence: string; note: string; pick?: boolean }[] = [
  { name: 'qwen3.5:4b-q4_K_M', label: 'Qwen 3.5, 4B', size: '3.3 GB', memory: '16 GB', licence: 'Apache 2.0', note: 'Found 22 of 23 details in our test notes, and nothing wrong.', pick: true },
  { name: 'qwen3.5:2b-q4_K_M', label: 'Qwen 3.5, 2B', size: '1.9 GB', memory: '8 GB', licence: 'Apache 2.0', note: 'Faster, but it got 4 details wrong in our test notes. For computers with less memory.' },
]
