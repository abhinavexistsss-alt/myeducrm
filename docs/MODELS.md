# Choosing a local model

EduCRM uses Ollama for every model task and no outside AI service. A real institution connects one before it opens. If the model stops, fixed rules do the simpler part of the work, and the screen says so.

## Recommendation

**One office computer with 16 GB of memory, running Qwen 3.5 4B.** It found 22 of 23 details in our test notes, got none wrong, and used 3.3 GB of memory.

| Where it runs | For | Against |
|---|---|---|
| **Office computer (recommended)** | One download. The manager controls the model and version. Counsellors' laptops stay fast. Student text stays on the office network. | One computer must stay on. Two people asking at once wait in line, and the screen shows how many are ahead. |
| Each counsellor's computer | Works without a shared machine | Every laptop needs the memory and the download. Versions drift apart. |
| Demo AI (the practice office only) | Nothing to install. | Prepared answers put together by fixed code. No model runs, and every answer says so. |
| Rules only (without a connected model) | Nothing to install. Instant. | Misses details in messy or mixed-language notes. Not AI, and never shown as AI |

## Measured here

Eight invented notes with 23 details to find, in Indian English and some Hindi, and five questions about one student. Written after the rules were finished, so neither side had seen them. Apple M4, 16 GB, Ollama 0.40.25, 27 December 2026. Run it yourself with `npm run check:models -- <model>`.

| | Rules only | Qwen 3.5 2B | **Qwen 3.5 4B** | Gemma 4 E2B | Qwen 3 8B |
|---|---|---|---|---|---|
| Valid structured output | Always | 8 of 8 | **8 of 8** | 8 of 8 | 8 of 8 |
| Details found | 10 of 23 | 21 of 23 | **22 of 23** | 21 of 23 | 23 of 23 |
| Wrong details | 0 | 4 | **0** | 3 | 0 |
| Summaries with the main point | 8 of 8 | 8 of 8 | **8 of 8** | 8 of 8 | 8 of 8 |
| Questions answered correctly | Fixed questions only | 5 of 5 | **5 of 5** | 4 of 5 | 5 of 5 |
| Time for a note | Instant | 7.7 s | **11.6 s** | 7.9 s | 19.4 s |
| Time for a question | Instant | 1.3 s | **2.8 s** | 1.7 s | 3.2 s |
| Memory while running | None | 1.7 GB | **3.3 GB** | Not measured | 5.4 GB |

The 8B run was made earlier the same evening, before small changes to the wording of the question prompt.

"Wrong" counts details that quote the note but misread it. A detail without a real quote is dropped before anyone sees it. Eight notes are enough to choose a default, not to promise an accuracy.

**A compact Qwen is enough for this work.** The 8B model found one more detail but took about two thirds longer and 2 GB more memory. The 2B model was faster but wrote four details the notes did not support, and a wrong detail costs more than a missing one. Gemma 4 E2B was also faster, with three wrong details. Nobody waits for the model in daily use: the rules prepare the note at once, and the model adds a second reading.

## Considered

Download sizes and licences were read from Ollama's own files. "Not run" means we make no claim about quality.

| Model | Download | Memory to plan for | Runs without a graphics card | Licence | Result |
|---|---|---|---|---|---|
| Qwen 3.5 4B | 3.3 GB | 16 GB computer | Yes. 17 s for a note on this Mac’s processor alone. An older PC will be slower | Apache 2.0 | **Chosen** |
| Qwen 3.5 2B | 1.9 GB | 8 GB computer | Yes. 9 s for a note, measured the same way | Apache 2.0 | Measured. Four wrong details, so only for computers with 8 GB |
| Qwen 3 8B | 5.2 GB | 16 GB, with little left for other programs | Slow | Apache 2.0 | Measured. One more detail found, but slower and larger |
| Qwen 3 4B instruct | 2.5 GB | 8 to 16 GB | Yes | Apache 2.0 | Not run. The download stalled on the day |
| Qwen 3 1.7B | 1.4 GB | 8 GB | Yes | Apache 2.0 | Not run |
| Gemma 4 E2B | 4.3 GB | 8 to 16 GB | Not measured | Apache 2.0 | Measured. Faster, but three wrong details and one wrong answer |
| Gemma 3 4B | 3.4 GB | 8 to 16 GB | Yes | Gemma Terms of Use | Not run. Its terms add use limits an institution must accept |
| Llama 3.2 3B | 2.0 GB | 8 GB | Yes | Llama 3.2 Community License | Not run. Its licence adds conditions |
| Phi-4 mini | 2.5 GB | 8 GB | Yes | MIT | Not run |
| Granite 4 micro | 2.1 GB | 8 GB | Yes | Apache 2.0 | Not run |

Memory figures are our planning advice: the model's size, room for the text, and room for the computer's own work.

## Speech

Dictation and recordings use Whisper base (Apache 2.0) through Transformers.js, inside the browser. The download is about 80 MB, once. The model files come from Hugging Face. The audio is not sent anywhere. A 13-second invented recording in an Indian English voice took under 3 seconds to transcribe once the model was ready, with every detail right.
