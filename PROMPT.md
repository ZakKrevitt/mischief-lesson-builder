# Copy for AI

Paste this into your coding agent.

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
