# mischief-lesson-builder

A topic in, a narrated lesson video out. A chat model writes the script, and every explaining picture is a diagram drawn as code: SVG rendered locally and revealed step by step as the narration reaches each part, so labels and numbers are always exact. A few scenes set the mood: an image model paints a still and [tbc/mischief-1](https://openrouter.ai/tbc/mischief-1) sets it moving. A speech model narrates each section, and ffmpeg assembles it with captions. All on one OpenRouter key, about $0.40 for a 90 second lesson.

You see the whole script and every diagram on a local review page before paying for anything beyond the script.

The sample is a five-section lesson on how ancient water clocks keep time (`samples/lesson.json`), with three diagrams and two scenes in a weathered stone, bronze and brass look.

![The pressure diagram from the sample](media/sample-diagram.png)


![Section 1 scene](media/sample-section1.gif)

Real run: section 1's still for $0.138 in 16.7 s, and a 3 s 480p clip for $0.015 in 25.1 s.

## Copy for AI

```text
Build a lesson builder in this project on OpenRouter: the user enters a topic and an audience,
and gets a 1 to 3 minute narrated lesson video with diagrams, a few moving scenes and captions.
Use https://github.com/ZakKrevitt/mischief-lesson-builder as the reference implementation:
src/mischief.ts (copy it in as-is), src/lib/ (the paid calls, cache, clips, ffmpeg and captions),
src/app/lesson.ts, src/app/diagram.ts and src/app/build.ts (the steps), and AGENTS.md (model facts
and rules).
Steps, each a separate command:
1. A chat model writes the lesson as JSON: sections, each with a heading, 2 to 4 sentences of
   narration, and a visual that is either a diagram (a complete SVG, viewBox 0 0 1280 720, parts
   wrapped in <g data-step="1">, <g data-step="2"> ... in the order the narration explains them)
   or a scene (an image prompt and a motion prompt). Save it as a file the user can edit.
2. Review, free: clean every SVG (no scripts, links, embedded images; one upright sans font list),
   render each reveal step to a 1280x720 PNG with @resvg/resvg-js, and write a local HTML page
   with the script, every diagram step and the cost still to pay. Ask the user to check the facts
   before any paid step. No image or video model ever draws a label or a number.
3. Scenes: one 16:9 still per scene section from an image model with one style line in front,
   then a 5 s 480p mischief clip from it, played forward and back to fit the narration.
4. Narration with a speech model, one file per section (POST /api/v1/audio/speech returns raw
   audio bytes, and may not report a cost: log the per-character estimate). Optionally transcribe
   each file with verbose_json word timestamps for captions; otherwise time captions from each
   file's length, split by sentence.
5. ffmpeg: each section runs as long as its narration plus a breath; diagram steps appear as their
   sentences start; captions as a subtitle track or burned in. A draft mode fills gaps (silence, the
   still, a blank card) so the user can watch the timing before paying for voice and clips.
Check current model ids and prices first (GET /api/v1/models?output_modalities=image,
GET /api/v1/audio/speech/models, GET /api/v1/models?output_modalities=transcription,
GET /api/v1/videos/models); do not trust ids from memory.
mischief limits: image to video only, a start image AND a prompt every time, 16:9 only, 3 or 5 s,
480p (832x480) or 720p, 16 fps, no audio, seed not repeatable. Async API: POST /api/v1/videos,
poll polling_url until completed, download /api/v1/videos/{id}/content?index=0 within 24 hours.
Read the key from OPENROUTER_API_KEY in .env and never hardcode it. Run at most 3 video jobs at
once and stop a batch when createBatchGuard in src/mischief.ts says so. Save each job id as soon as
it is submitted, and cache every paid output by a hash of its inputs so a rerun never pays twice.
Show the cost and wall time of every call and the total. Never retry a paid call automatically.
```

## Quickstart

Needs Node 20.12 or newer and ffmpeg.

```bash
git clone https://github.com/ZakKrevitt/mischief-lesson-builder && cd mischief-lesson-builder
npm install
cp .env.example .env          # then paste your key from openrouter.ai/settings/keys
npm test                      # offline, no key used, about 30 s
```

The smallest real run, the sample's diagrams (free) and one scene as a still and a 3 s clip, about $0.155:

```bash
npm run test-run              # media/sample-diagram.png, media/sample-section1.jpg, .mp4 and .gif
```

It also writes a silent draft of the whole sample lesson to `runs/sample/draft.mp4`, free.

A lesson of your own:

```bash
npm run plan -- "how tides work" --audience "ten year olds" --name tides   # under $0.01
open runs/tides/review.html                    # read the script and every diagram; edit runs/tides/lesson.json
npm run review -- tides                        # free: redraws the diagrams and the page after an edit
npm run assemble -- tides --draft              # free: a silent preview with the real timing
npm run stills -- tides                        # one per scene section, about $0.14 each
npm run scenes -- tides                        # 5 s 480p clips, $0.025 each
npm run voice -- tides --align                 # narration, a few cents, plus word timing
npm run assemble -- tides --gif                # runs/tides/lesson.mp4 and .srt, free
```

## Commands

| Command | What it does | Costs |
| --- | --- | --- |
| `npm run plan -- "<topic>"` | Writes `lesson.json` and the review page. `--audience`, `--sections 6`, `--style "..."`, `--name`, or `--from my-lesson.json --name x` to skip the chat call | under $0.01 |
| `npm run review -- <name>` | Redraws every diagram step and `review.html` after you edit `lesson.json` | free |
| `npm run stills -- <name>` | One 16:9 still per scene section. `--section 5`, `--again` with `--section` for a new version | about $0.14 a still |
| `npm run scenes -- <name>` | One mischief clip per scene section. `--duration 5` or `3`, `--resolution 480p` or `720p`, `--section`, `--retry-failed` | $0.025 per 5 s clip at 480p |
| `npm run voice -- <name>` | One narration file per section. `--align` also transcribes each for word-timed captions, `--section` | about $0.04 per 1,000 characters, plus a fraction of a cent to align |
| `npm run assemble -- <name>` | `lesson.mp4` and `lesson.srt`. `--draft` fills what is missing, `--burn`, `--gif` | free |
| `npm run status -- <name>` | What each section has, and the spend so far | free |
| `npm run projects` | Every lesson in `runs/` with its spend | free |
| `npm run models` | Today's model ids and prices from OpenRouter | free, no key |

Every paid command prints its estimate first; add `--dry-run` to stop there. Then it prints each call's real cost and wall time, and the run and lesson totals. Nothing is paid twice: a step run again reuses what it made, editing one section's narration re-voices only that section, and a clip that was cut off mid-run resumes its saved job.

## What to expect

- Check every fact in the script. A fluent narration of a wrong fact is worse than no lesson. The review page says so at the top for a reason.
- The diagrams carry the teaching; scenes are atmosphere. The planning prompt asks for scenes only to open, close, or show what a thing looks like.
- A model-written SVG is cleaned before it is drawn: scripts, links, embedded images and foreign content are refused with a message naming the section, and every font is set to one upright sans list. A diagram that looks wrong is fixed by editing its `svg` in `lesson.json` and running `review` again, for free.
- Diagram steps appear as the sentence that explains them starts. With fewer sentences than steps they are spread evenly.
- Speech may not report its cost. In our runs the speech endpoint returned no cost and the generation lookup returned none either, so voice lines are logged at the per-character estimate (marked "(estimate)"). Check https://openrouter.ai/activity for the real figure.
- The default voice, elevenlabs/eleven-v4-turbo, and the default aligner, openai/whisper-large-v3, are listed by OpenRouter; whisper and hexgrad/kokoro-82m were confirmed by a real run in the sister kit (see AGENTS.md). If one fails, set `MISCHIEF_SPEECH_MODEL`, `MISCHIEF_VOICE` or `MISCHIEF_TRANSCRIBE_MODEL` in `.env`. Without `--align`, or when no timestamps come back, captions are timed by sentence length.

## Layout

```text
src/mischief.ts         the mischief client, copied unchanged from mischief-template
src/lib/                the paid calls, cache and ledger, clips, ffmpeg, captions (shared by the Tier C kits)
src/app/lesson.ts       the lesson format, the planning prompt, checks, SVG clean-up, steps and timing
src/app/diagram.ts      SVG to 1280x720 PNG, one per step
src/app/build.ts        the steps
src/app/cli.ts          the npm run commands
scripts/test-run.ts     the sample's diagrams, one still and one clip
scripts/models.ts       today's model ids and prices
samples/lesson.json     the water clock lesson, hand-written
test/                   offline tests against a fake OpenRouter
AGENTS.md               model facts and rules for coding agents
```

## Keys

The key lives only in `.env`, which git ignores. `npm install` turns on a pre-push hook that refuses to push anything that looks like a key, in the files or in history. Run it by hand with `npm run check-keys`.

## License

MIT
