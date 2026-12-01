# AGENTS.md

Notes for coding agents working in this repo or copying it into another project.

## What this repo is

A topic in, a narrated lesson video out. A chat model writes the lesson as JSON; each section has narration and either a diagram (SVG, drawn locally) or a scene (an image model still animated by `tbc/mischief-1`). A speech model narrates each section, and ffmpeg assembles it with captions. Every step is its own command, and a free review page shows the script and every diagram before anything else is paid for.

- `src/app/lesson.ts`: the pure parts, no I/O: the `Lesson` type, `lessonMessages` (the planning prompt), `validateLesson`, `cleanSvg`, `stepsOf` and `svgAtStep` (reveal steps), `revealTimes`, `stillPrompt`, `sectionLength`.
- `src/app/diagram.ts`: `renderSvg` and `renderSteps`, SVG to 1280x720 PNG with `@resvg/resvg-js`. Free and offline.
- `src/app/build.ts`: the steps (`planLesson`, `importLesson`, `writeReview`, `makeStills`, `makeScenes`, `makeVoice`, `assemble`) and `status`.
- `src/app/config.ts`: default models, the scene look and the diagram background, each overridable from `.env`.
- `src/app/cli.ts`: the `npm run` commands. `scripts/test-run.ts` renders the sample's diagrams and makes one still and one clip.

## How a lesson is stored

```text
runs/<name>/lesson.json      title, topic, audience, style, and the sections. Edit freely
runs/<name>/state.json       still variants
runs/<name>/review.html      the script, every diagram step, scene stills and clips, the cost still to pay
runs/<name>/diagrams/        section-N-step-K.png, redrawn on every review and assemble
runs/<name>/cache/           every paid output by the hash of its inputs
runs/<name>/costs.jsonl      one line per paid call
runs/<name>/lesson.mp4, .srt (or draft.mp4, .srt)
```

## Diagrams

No image or video model draws anything with labels or numbers: they garble text. The chat model writes each diagram as SVG with `viewBox="0 0 1280 720"`, and `@resvg/resvg-js` renders it to PNG locally, for free, on every `review` and `assemble`.

`cleanSvg` runs on every diagram when `lesson.json` is read. It refuses scripts, `foreignObject`, embedded `<image>`s, external links and `url()`s, `@import` and event handlers, with a message naming the section; it requires a 16:9 viewBox; and it removes every `font-family` and sets one upright sans list on the root (`DIAGRAM_FONTS`), turning any italic or oblique text upright. A diagram with no background of its own is drawn on `MISCHIEF_DIAGRAM_BACKGROUND`.

Reveal: parts wrapped in `<g data-step="1">`, `<g data-step="2">` (up to 6) appear in that order; parts without `data-step` show from the start. Frame k hides every group with a higher step (`display="none"`). `revealTimes` starts step k with the sentence that explains it: with at least as many sentences as steps, the steps are spread over the sentence starts; with fewer, evenly over the narration. Each step is a still shown until the next, cut on the 24 fps grid.

## Scenes, voice and assembly

A scene section gets one 16:9 still (the lesson's style line, then the image prompt, then "no text, no real people") and one 5 s 480p mischief clip from it, played forward and back (ping-pong) to the section's length so there is no jump. Each section runs as long as its narration plus 0.6 s; before the voice exists, a reading-time guess (2.5 words a second) is used, so the review page and `--draft` show realistic timing.

Narration is one speech call per section, cached by its exact text, so editing one section re-voices only that one. `voice --align` also transcribes each narration file for word timestamps; captions then follow the voice word by word (`cuesFor`). Without it, or when no timestamps come back, captions are the known narration split by sentence and timed by length (`fromText`), which is exact in wording and close in timing.

`assemble` refuses to run with a section missing its voice or clip, and lists them. `assemble --draft` fills the gaps: silence of the guessed length, the still with a slow push-in, or a blank card, and writes `draft.mp4`. Captions are a soft subtitle track plus the `.srt`; `--burn` burns them in when ffmpeg has libass.

## What it costs

| Step | For the 5-section sample (2 scenes, about 90 s) | Cost |
| --- | --- | --- |
| Script | 1 chat call | under $0.01 |
| Diagrams | 3, rendered locally | free |
| Stills | 2 | about $0.28 |
| Scene clips | 2 at 5 s 480p | $0.05 |
| Narration | about 1,250 characters with `elevenlabs/eleven-v4-turbo` | about $0.05 |
| Word timing | about 90 s with `openai/whisper-large-v3` | under $0.001 |

About $0.40 in all. Every command prints its estimate first, then each call's real cost and wall time, then the run and lesson totals.

## Model facts

Checked against OpenRouter on 2026-12-01. "Tested" means a paid run from one of the mischief kits confirmed it; "listed" means OpenRouter's model API and docs show it but no kit has run it yet. Run `npm run models` (free, no key) for today's ids and prices before changing a default.

| Step | Default model | Endpoint | Price | Status |
| --- | --- | --- | --- | --- |
| Plan (chat, JSON) | `google/gemini-3.8-flash` | `POST /api/v1/chat/completions`, `response_format: {type: "json_object"}` | $0.000000825 in, $0.000004125 out per token; a plan is well under $0.01 | listed |
| Stills | `google/gemini-3-pro-image` | `POST /api/v1/chat/completions`, `modalities: ["image","text"]`, `image_config: {aspect_ratio: "16:9"}` | about $0.14 a still | tested (atlas, swarm, beat-cutter, recipes) |
| Motion | `tbc/mischief-1` | `POST /api/v1/videos` (async) | $0.005/s at 480p, $0.01/s at 720p | tested (every kit) |
| Speech | `elevenlabs/eleven-v4-turbo`, voice `george` | `POST /api/v1/audio/speech` | $0.00004 per character | listed, untested (`hexgrad/kokoro-82m` tested in podcast-to-video) |
| Word timing (`--align`) | `openai/whisper-large-v3` | `POST /api/v1/audio/transcriptions` | $0.0000075 per second of audio | tested (podcast-to-video) |

Every default can be changed in `.env` (see `src/app/config.ts`) without touching code.

### Speech

Confirmed 2026-12-01 in mischief-podcast-to-video: `hexgrad/kokoro-82m` with voices `af_heart` and `bm_george` returned MP3 (10 lines, 1,069 characters, 73.6 s of audio). No cost came back for any of the 10 calls, from the response or from `/generation`, so they were logged at the per-character estimate ($0.0011). The default, `elevenlabs/eleven-v4-turbo`, has not been run by a kit yet.

From OpenRouter's text-to-speech guide: `POST /api/v1/audio/speech` with `{model, input, voice, response_format}` is OpenAI compatible and returns raw audio bytes, not JSON. `response_format` is `mp3`, `pcm` or `wav` and defaults to `pcm`; `wav` works only on Gemini TTS, and Gemini and HeyGen refuse `mp3`. The response has no cost in it, only an `X-Generation-Id` header: the client reads `total_cost` from `GET /api/v1/generation?id=...` (free) and falls back to the per-character estimate. Voice ids are per model: `GET /api/v1/audio/speech/models/<author>/<slug>`. `elevenlabs/eleven-v4-turbo` lists `george`, `sarah`, `adam` and 18 more, mp3 or pcm. Cheaper listed options: `hexgrad/kokoro-82m` (about $0.000001 per character, voices like `af_heart`, `bm_george`), `deepgram/aura-2`. The client sniffs the bytes, so a provider that sends PCM when asked for MP3 still works (wrapped as 24 kHz mono WAV).

### Transcription

Confirmed 2026-12-01 in mischief-podcast-to-video: `openai/whisper-large-v3` on a 73.6 s file returned 22 segments and 201 words, every word with start and end times, for $0.00055 (`usage.cost` reported) in 2.8 s.

From OpenRouter's speech-to-text guide: `POST /api/v1/audio/transcriptions` with a JSON body `{model, input_audio: {data: <base64, no data: prefix>, format: "mp3"}, response_format: "verbose_json", timestamp_granularities: ["segment","word"]}`. The response has `text`, `segments` (start, end, text), `words` (word, start, end) and `usage.cost`. Which fields come back varies by provider; models that cannot do `verbose_json` return a free 400 (`openai/gpt-4o-transcribe` is one). Uploads are capped at 25 MB on most providers, and providers time out after 60 s of processing per request, so long audio is split into chunks with ffmpeg and the timestamps are offset by each chunk's start. When a model returns no timestamps, the kit times things from the audio file lengths instead.

### Images

`google/gemini-3-pro-image` through chat completions returns the image as a `data:image/png;base64,...` URL in `choices[0].message.images[0].image_url.url`. 4K needs `google/gemini-3-pro-image-preview` with `image_config.image_size: "4K"`; the non-preview id refuses 4K with a free 400. `usage.cost` is reported.

### mischief

| Fact | Value |
| --- | --- |
| Model id | `tbc/mischief-1` (provider Ambient) |
| Input | One `first_frame` image AND a text prompt. Both are required (400 without a prompt). No `last_frame` |
| Output | 16:9 only: 480p is 832x480, 720p is 1280x720. Other image shapes are center-cropped. 16 fps, H.264, no audio |
| Duration | 3 or 5 s (3.06 s or 5.06 s of video) |
| Seed | Accepted but not repeatable: keep the MP4, not the seed |
| Price | $0.005 per second at 480p, $0.01 at 720p. `usage.cost` on the completed job matches |
| Wall time | 16 to 27 s per clip |
| Lifetime | Downloads expire after 24 hours |

The API is async: `POST /api/v1/videos` returns `{id, polling_url}`; poll `polling_url` until `status` is `completed` (or `failed`, `cancelled`, `expired`); download `/api/v1/videos/{id}/content?index=0`.

## Rules for code that calls OpenRouter here

- Every POST is a paid generation. Never retry one automatically. Polls, downloads and the free `/generation` cost lookup are the only things retried.
- Cache every paid output by a hash of its exact inputs (`Store` in `src/lib/store.ts`), so running a step again never pays twice. To make a new version on purpose, change an input (the kits use a `variant` number); the old file stays.
- Save a video job's id as soon as `submit()` returns, before polling (`src/lib/clips.ts` does). After a poll or download error, the clip stays `submitted` and the next run resumes the job for free with `poll()` and `download()`. Only a clip with no job, or one that ended `failed`, `cancelled` or `expired`, is submitted again.
- A video submit (mischief or Seedance) that failed and may have been billed (a 5xx or a network error) is not submitted again on the next run unless the user passes `--retry-failed`, because the first job may be running: check https://openrouter.ai/activity first.
- Run video jobs 3 at a time (`mapWithConcurrency`) and stop a batch when `createBatchGuard()` says so: a bad key (401), no credits (402), no access (403), 3 submits in a row failing with a 5xx, a network error or a 429, or 5 may-be-billed failures in one batch.
- Errors from every call are `MischiefError`s with a phase, so `billingOutcome(err)` works on all of them: a 4xx, or an error before the request, is `not_billed`; a 5xx, a network error, or a 200 whose body was unusable is `may_be_billed`.
- Show the cost and wall time of every call, and the run and project totals (`costs.jsonl` per project). Use `usage.cost` when OpenRouter reports it, the price table in `src/lib/prices.ts` otherwise. An unknown cost makes a total unknown, never $0.
- Read the key from `OPENROUTER_API_KEY` in `.env`. Never hardcode it, never log it. The mischief client sends it only to openrouter.ai and its subdomains, never to signed storage URLs.
- mischief is image to video only: every clip needs a start image and a prompt. Do not promise a repeatable clip from a seed.
- Use only images, audio and words you own or have rights to. Do not generate likenesses of real people.

## Tests

`npm test` runs everything offline in about 30 s: `test/fake-openrouter.ts` is a local server that answers every endpoint with real media made by ffmpeg, so the tests drive the real pipeline, cache, resume, batch guard and ffmpeg assembly with no key and no spend. `npm run typecheck` too, before pushing. ffmpeg must be installed.

## Layout of the shared code

`src/mischief.ts` is copied unchanged from [mischief-template](https://github.com/ZakKrevitt/mischief-template); change it there and copy it out. `src/lib/` is the same in the Tier C kits (short-film, podcast-to-video, lesson-builder):

```text
src/lib/openrouter.ts   chatJson, image, speech, transcribe, music: one paid call each, with cost and wall time
src/lib/clips.ts        makeClips: mischief takes with saved job ids, resume, batch guard, 3 at a time
src/lib/store.ts        the hash cache for paid outputs and the costs.jsonl ledger
src/lib/ffmpeg.ts       fit a clip to a length (hold, loop, ping-pong), stills as video, joins, music ducking, mux
src/lib/captions.ts     SRT from word or segment timestamps, or from known text spread over a known length
src/lib/audio.ts        SSE audio chunks, magic-byte sniffing, PCM to WAV
src/lib/prices.ts       the price table for estimates
src/lib/project.ts      runs/<name>/ folders and project names
src/app/lesson.ts       the lesson format, prompt, checks, SVG clean-up, steps and timing (pure)
src/app/diagram.ts      SVG to PNG with @resvg/resvg-js
src/app/build.ts        the steps
```

## Extending

- More steps: raise `MAX_STEPS` in `src/app/lesson.ts` and say so in the prompt. Steps are plain groups, so any SVG editor can make them.
- Animated diagrams beyond reveals (a level falling, a pointer rising) are best done by rendering more frames of the same SVG with changed attributes in `src/app/diagram.ts`, still locally. Do not hand a diagram to mischief or an image model.
- Another voice: set `MISCHIEF_SPEECH_MODEL` and `MISCHIEF_VOICE`, and add its per-character price to `src/lib/prices.ts`.
- Keep paid actions in the CLI, behind the review page.

## Sample

`samples/lesson.json` is a hand-written five-section lesson on ancient water clocks: an opening scene, three diagrams (an outflow clock, why the level falls fast then slow, the constant-pressure inflow clock with a float), and a closing scene. The facts are kept to well established ones (the Greek name means water thief; Egyptian outflow clocks with sloped walls; Alexandrian inflow clocks with floats more than two thousand years ago). `npm run test-run` needs no chat call and no voice.
