/**
 * build.ts: the steps, each a separate command so the user can stop, look and edit
 * between them.
 *
 *   plan      chat model -> runs/<name>/lesson.json (edit it freely), then review
 *   review    free: renders every diagram step and writes review.html
 *   stills    one 16:9 still per scene section
 *   scenes    one mischief clip per scene section
 *   voice     one narration file per section; --align also transcribes them for word timing
 *   assemble  free: ffmpeg puts it together with captions (--draft fills gaps for a preview)
 *
 * runs/<name>/state.json holds only the user's choices (still variants). Everything
 * paid is found again by the hash of its inputs, so editing one section's narration
 * re-voices that section only.
 */

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { estimateCostUsd, type Duration, type Resolution } from "../mischief.ts";
import { chatJson, image, speech, transcribe, type Transcript } from "../lib/openrouter.ts";
import { Store, ledgerTotals, money, writeAtomic } from "../lib/store.ts";
import { clipKey, makeClips, type ClipSpec } from "../lib/clips.ts";
import { colorVideo, concatAudio, concatVideos, fitVideo, makeGif, mux, OUT_FPS, probeDuration, requireFfmpeg, silenceWav, stillVideo, toWav, withTempDir } from "../lib/ffmpeg.ts";
import { cuesFor, fromText, toSrt, type Cue } from "../lib/captions.ts";
import { estimateUsd } from "../lib/prices.ts";
import { assertName, freeName, projectDir } from "../lib/project.ts";
import { config } from "./config.ts";
import { renderSteps } from "./diagram.ts";
import { lessonMessages, revealTimes, sectionLength, stillPrompt, validateLesson, type Lesson, type SceneVisual } from "./lesson.ts";

export interface State {
  /** Still version per section (1-based). Bumped by `stills --again`. */
  variants: Record<string, number>;
}

export interface Build {
  name: string;
  dir: string;
  lesson: Lesson;
  state: State;
  store: Store;
  log: (line: string) => void;
}

export async function openLesson(name: string, log: (l: string) => void = console.log): Promise<Build> {
  assertName(name);
  const dir = projectDir(name);
  const file = join(dir, "lesson.json");
  if (!existsSync(file)) throw new Error(`No lesson called ${name}. Start one with npm run plan -- "your topic".`);
  const lesson = validateLesson(JSON.parse(await readFile(file, "utf8")), { style: config.style });
  const stateFile = join(dir, "state.json");
  const state: State = existsSync(stateFile) ? JSON.parse(await readFile(stateFile, "utf8")) : { variants: {} };
  return { name, dir, lesson, state, store: new Store(dir, log), log };
}

async function saveState(b: Build) {
  await writeAtomic(join(b.dir, "state.json"), JSON.stringify(b.state, null, 2) + "\n");
}

async function writeLesson(dir: string, lesson: Lesson) {
  await mkdir(dir, { recursive: true });
  await writeAtomic(join(dir, "lesson.json"), JSON.stringify(lesson, null, 2) + "\n");
}

export function sectionNumbers(b: Build, only?: number[], kind?: "scene" | "diagram"): number[] {
  const all = b.lesson.sections.map((_, i) => i + 1);
  for (const n of only ?? []) if (!all.includes(n)) throw new Error(`There is no section ${n}; the lesson has ${all.length}.`);
  const picked = only?.length ? only : all;
  return kind ? picked.filter((n) => b.lesson.sections[n - 1]!.visual.kind === kind) : picked;
}

const scene = (b: Build, n: number) => b.lesson.sections[n - 1]!.visual as SceneVisual;

// 1. Plan

export async function planLesson(topic: string, opts: { audience?: string; sections?: number; style?: string; name?: string; log?: (l: string) => void; onStore?: (store: Store) => Promise<void> } = {}): Promise<Build> {
  const log = opts.log ?? console.log;
  const name = opts.name ?? freeName(topic.split(/\s+/).slice(0, 5).join(" "));
  assertName(name);
  const dir = projectDir(name);
  if (existsSync(join(dir, "lesson.json"))) throw new Error(`${name} already has a lesson. Edit ${join(dir, "lesson.json")} or pick another --name.`);
  const sections = opts.sections ?? 6;
  if (sections < 2 || sections > 10) throw new Error("--sections must be 2 to 10.");
  const audience = opts.audience ?? "curious adults with no background in the subject";
  const style = opts.style ?? config.style;
  const store = new Store(dir, log);
  await opts.onStore?.(store);
  const { value } = await store.json("plan", "lesson script", { model: config.chatModel, topic, audience, sections, style }, () =>
    chatJson({ model: config.chatModel, messages: lessonMessages(topic, audience, sections, style) }, { title: config.title }),
  );
  const lesson = validateLesson({ ...(value as object), topic, audience, style }, { style });
  await writeLesson(dir, lesson);
  const b: Build = { name, dir, lesson, state: { variants: {} }, store, log };
  await saveState(b);
  return b;
}

/** Starts a lesson from a lesson file you wrote yourself (no chat call). */
export async function importLesson(file: string, name: string, log: (l: string) => void = console.log): Promise<Build> {
  assertName(name);
  const lesson = validateLesson(JSON.parse(await readFile(file, "utf8")), { style: config.style });
  const dir = projectDir(name);
  if (!existsSync(join(dir, "lesson.json"))) await writeLesson(dir, lesson);
  return openLesson(name, log);
}

// 2. Review (free)

/** Renders every diagram step to runs/<name>/diagrams/. Returns the PNG paths per section. */
export async function renderDiagrams(b: Build): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  const dir = join(b.dir, "diagrams");
  await mkdir(dir, { recursive: true });
  for (const n of sectionNumbers(b, undefined, "diagram")) {
    const v = b.lesson.sections[n - 1]!.visual;
    if (v.kind !== "diagram") continue;
    const paths: string[] = [];
    for (const { step, png } of renderSteps(v.svg)) {
      const p = join(dir, `section-${n}${step ? `-step-${step}` : ""}.png`);
      await writeFile(p, png);
      paths.push(p);
    }
    out.set(n, paths);
  }
  return out;
}

/** The estimate for everything paid that is not made yet. */
export async function estimateRemaining(b: Build): Promise<{ stills: number | null; scenes: number; voice: number | null; total: number | null }> {
  const perStill = estimateUsd(config.imageModel, { images: 1 });
  let stillsNeeded = 0;
  let scenes = 0;
  let chars = 0;
  for (const n of sectionNumbers(b)) {
    const s = b.lesson.sections[n - 1]!;
    if (s.visual.kind === "scene") {
      if (!(await stillPath(b, n))) stillsNeeded++;
      if (!(await clipPath(b, n))) scenes += estimateCostUsd(5, "480p");
    }
    if (!(await voicePath(b, n))) chars += s.narration.length;
  }
  const voice = chars ? estimateUsd(config.speechModel, { characters: chars }) : 0;
  // A model with no price on file makes its line, and the total, "cost unknown", never $0.
  const stills = stillsNeeded === 0 ? 0 : perStill === null ? null : perStill * stillsNeeded;
  return { stills, scenes, voice, total: voice === null || stills === null ? null : stills + scenes + voice };
}

/** A local page with the whole script, every diagram step, and every scene still or its prompt. */
export async function writeReview(b: Build): Promise<string> {
  const diagrams = await renderDiagrams(b);
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const rows: string[] = [];
  let total = 0;
  for (const n of sectionNumbers(b)) {
    const s = b.lesson.sections[n - 1]!;
    const voice = await voicePath(b, n);
    const len = sectionLength(s.narration, voice ? probeDuration(voice) : null);
    total += len;
    let media: string;
    let note = "";
    if (s.visual.kind === "diagram") {
      media = (diagrams.get(n) ?? []).map((p, i, all) => `<figure><img src="${esc(relative(b.dir, p))}" alt="Section ${n} diagram${all.length > 1 ? `, step ${i + 1}` : ""}"><figcaption>${all.length > 1 ? `Step ${i + 1}` : "Diagram"}</figcaption></figure>`).join("");
    } else {
      const still = await stillPath(b, n);
      const clip = await clipPath(b, n);
      media = [
        still ? `<figure><img src="${esc(relative(b.dir, still))}" alt="Section ${n} still"><figcaption>Still</figcaption></figure>` : `<div class="missing">No still yet</div>`,
        clip ? `<figure><video src="${esc(relative(b.dir, clip))}" muted loop playsinline controls></video><figcaption>Clip</figcaption></figure>` : "",
      ].join("");
      note = `<p><b>Scene:</b> ${esc(s.visual.image)}</p><p><b>Motion:</b> ${esc(s.visual.motion)}</p>`;
    }
    rows.push(`<section><h2>${n}. ${esc(s.heading || "Untitled")} <span>${s.visual.kind}, about ${len.toFixed(0)} s${voice ? ", voiced" : ""}</span></h2><p class="say">${esc(s.narration)}</p><div class="media">${media}</div>${note}</section>`);
  }
  const est = await estimateRemaining(b);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(b.lesson.title)}: review</title><style>
:root{color-scheme:light dark;--bg:#f6f5f2;--fg:#1c1c1c;--muted:#6b6b6b;--line:#dddad3}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#ececec;--muted:#9a9a9a;--line:#2c2c2c}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px}h1{font-size:22px;margin:0 0 4px}
header p{color:var(--muted);margin:0 0 8px;max-width:75ch}section{border-top:1px solid var(--line);padding:16px 0}
h2{font-size:16px;margin:0 0 8px}h2 span{color:var(--muted);font-weight:400}.say{font-size:17px;max-width:70ch}
.media{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px;margin:8px 0}
img,video{width:100%;aspect-ratio:16/9;object-fit:contain;background:#000;display:block}
figure{margin:0}figcaption{color:var(--muted);font-size:13px}.missing{aspect-ratio:16/9;display:grid;place-items:center;border:1px dashed var(--line);color:var(--muted)}
p{margin:6px 0;max-width:75ch}</style></head><body><main><header><h1>${esc(b.lesson.title)}</h1>
<p>For ${esc(b.lesson.audience || "a general audience")}. About ${Math.round(total)} s. Check every fact before you pay for a voice: a fluent narration of a wrong fact is worse than no lesson.</p>
<p>Still to pay for: stills ${money(est.stills)}, scene clips (5 s, 480p) ${money(est.scenes)}, voice ${money(est.voice)}. Diagrams are drawn here for free.</p></header>${rows.join("")}</main></body></html>`;
  const out = join(b.dir, "review.html");
  await writeFile(out, html);
  return out;
}

// 3. Stills

const variantOf = (b: Build, n: number) => b.state.variants[n] ?? 1;
const stillInputs = (b: Build, n: number) => ({ kind: "still", model: config.imageModel, prompt: stillPrompt(b.lesson, scene(b, n)), variant: variantOf(b, n) });

export async function stillPath(b: Build, n: number): Promise<string | null> {
  if (b.lesson.sections[n - 1]?.visual.kind !== "scene") return null;
  const e = await b.store.entry(stillInputs(b, n));
  return e?.file ? join(b.store.cacheDir, e.file) : null;
}

export async function makeStills(b: Build, opts: { sections?: number[]; again?: boolean } = {}): Promise<string[]> {
  const sections = sectionNumbers(b, opts.sections, "scene");
  if (opts.again) {
    if (!opts.sections?.length) throw new Error("--again needs --section: say which still to make again.");
    for (const n of sections) b.state.variants[n] = variantOf(b, n) + 1;
    await saveState(b);
  }
  const paths: string[] = [];
  for (const n of sections) {
    const inputs = stillInputs(b, n);
    const { path } = await b.store.file("still", `section ${n} still${inputs.variant > 1 ? ` v${inputs.variant}` : ""}`, inputs, () =>
      image({ model: config.imageModel, prompt: inputs.prompt }, { title: config.title }),
      estimateUsd(config.imageModel, { images: 1 }),
    );
    paths.push(path);
  }
  await writeReview(b);
  return paths;
}

// 4. Scenes

const CLIP_CHOICES: [Duration, Resolution][] = [[5, "720p"], [5, "480p"], [3, "720p"], [3, "480p"]];

async function specFor(b: Build, n: number, duration: Duration, resolution: Resolution): Promise<ClipSpec | null> {
  const still = await stillPath(b, n);
  if (!still) return null;
  return { image: still, prompt: scene(b, n).motion, duration, resolution, take: 1, label: `section ${n} clip` };
}

/** The finished clip for a scene section with its current still and motion, longest and sharpest first. */
export async function clipPath(b: Build, n: number): Promise<string | null> {
  for (const [d, r] of CLIP_CHOICES) {
    const spec = await specFor(b, n, d, r);
    if (!spec) return null;
    const mp4 = join(b.store.cacheDir, `${await clipKey(spec)}.mp4`);
    if (existsSync(mp4)) return mp4;
  }
  return null;
}

export async function makeScenes(b: Build, opts: { sections?: number[]; duration?: Duration; resolution?: Resolution; retryFailed?: boolean } = {}) {
  const specs: ClipSpec[] = [];
  for (const n of sectionNumbers(b, opts.sections, "scene")) {
    const spec = await specFor(b, n, opts.duration ?? 5, opts.resolution ?? "480p");
    if (!spec) throw new Error(`Section ${n} has no still for its current prompt. Run: npm run stills -- ${b.name} --section ${n}`);
    specs.push(spec);
  }
  const results = await makeClips(b.store, specs, { log: b.log, retryFailed: opts.retryFailed });
  await writeReview(b);
  return results;
}

// 5. Voice

const voiceInputs = (text: string) => ({ kind: "voice", model: config.speechModel, voice: config.voice, text });
const alignInputs = (text: string) => ({ kind: "align", model: config.transcribeModel, voice: voiceInputs(text) });

export async function voicePath(b: Build, n: number): Promise<string | null> {
  const e = await b.store.entry(voiceInputs(b.lesson.sections[n - 1]!.narration));
  return e?.file ? join(b.store.cacheDir, e.file) : null;
}

async function alignment(b: Build, n: number): Promise<Transcript | null> {
  const e = await b.store.entry(alignInputs(b.lesson.sections[n - 1]!.narration));
  return (e?.value as Transcript | undefined) ?? null;
}

export function estimateVoice(b: Build, sections: number[]) {
  return estimateUsd(config.speechModel, { characters: sections.reduce((a, n) => a + b.lesson.sections[n - 1]!.narration.length, 0) });
}

/**
 * One narration file per section. With align, each file is also transcribed for word
 * timestamps, so captions follow the voice word by word; without it (or when the
 * model returns no timestamps) captions are timed by sentence length.
 */
export async function makeVoice(b: Build, opts: { sections?: number[]; align?: boolean } = {}): Promise<{ section: number; path: string; seconds: number }[]> {
  const out: { section: number; path: string; seconds: number }[] = [];
  for (const n of sectionNumbers(b, opts.sections)) {
    const text = b.lesson.sections[n - 1]!.narration;
    const { path } = await b.store.file("voice", `section ${n} voice`, voiceInputs(text), () =>
      speech({ model: config.speechModel, input: text, voice: config.voice }, { title: config.title }),
      estimateUsd(config.speechModel, { characters: text.length }),
    );
    const seconds = probeDuration(path);
    if (opts.align) {
      const { value } = await b.store.json("align", `section ${n} word timing`, alignInputs(text), async () =>
        transcribe({ model: config.transcribeModel, audio: new Uint8Array(await readFile(path)), format: path.split(".").pop()!, seconds }, { title: config.title }),
        estimateUsd(config.transcribeModel, { seconds }),
      );
      if (value.words.length === 0 && value.segments.length === 0) b.log(`  section ${n}: no timestamps came back; captions will be timed by sentence.`);
    }
    out.push({ section: n, path, seconds });
  }
  await writeReview(b);
  return out;
}

// 6. Assemble (free)

export interface Part {
  section: number;
  start: number;
  length: number;
  voice: { path: string; seconds: number } | null;
  picture: { kind: "diagram"; frames: string[]; at: number[] } | { kind: "clip"; path: string } | { kind: "still"; path: string } | { kind: "blank" };
}

/** What each section shows and how long it runs. Reads only what is on disk. */
export async function timeline(b: Build, opts: { draft?: boolean } = {}): Promise<Part[]> {
  const diagrams = await renderDiagrams(b);
  const parts: Part[] = [];
  const missing: string[] = [];
  let t = 0;
  for (const n of sectionNumbers(b)) {
    const s = b.lesson.sections[n - 1]!;
    const vp = await voicePath(b, n);
    const voice = vp ? { path: vp, seconds: probeDuration(vp) } : null;
    if (!voice) missing.push(`section ${n} has no voice (npm run voice -- ${b.name})`);
    const length = sectionLength(s.narration, voice?.seconds ?? null);
    let picture: Part["picture"];
    if (s.visual.kind === "diagram") {
      const frames = diagrams.get(n)!;
      picture = { kind: "diagram", frames, at: revealTimes(s.narration, frames.length, voice?.seconds ?? length - 0.6) };
    } else {
      const clip = await clipPath(b, n);
      const still = await stillPath(b, n);
      if (clip) picture = { kind: "clip", path: clip };
      else {
        missing.push(`section ${n} has no scene clip (npm run ${still ? "scenes" : "stills"} -- ${b.name} --section ${n})`);
        picture = still ? { kind: "still", path: still } : { kind: "blank" };
      }
    }
    parts.push({ section: n, start: t, length, voice, picture });
    t += length;
  }
  if (missing.length && !opts.draft) throw new Error(`Not ready to assemble:\n- ${missing.join("\n- ")}\nOr add --draft for a preview that fills the gaps (silence, the still, a blank card).`);
  return parts;
}

export async function assemble(b: Build, opts: { burn?: boolean; gif?: boolean; draft?: boolean } = {}): Promise<{ video: string; srt: string; seconds: number; burned: boolean }> {
  requireFfmpeg();
  const parts = await timeline(b, opts);
  const base = opts.draft ? "draft" : "lesson";
  const out = join(b.dir, `${base}.mp4`);
  const srt = join(b.dir, `${base}.srt`);
  let burned = false;
  await withTempDir(async (tmp) => {
    const videos: string[] = [];
    const audios: string[] = [];
    const cues: Cue[] = [];
    const grid = (s: number) => Math.round(s * OUT_FPS) / OUT_FPS;
    let prevEnd = 0;
    for (const [i, p] of parts.entries()) {
      // Each section ends on the frame grid, so the picture never drifts from the voice.
      const end = grid(p.start + p.length);
      const len = end - prevEnd;
      const pic = p.picture;
      if (pic.kind === "diagram") {
        pic.frames.forEach((frame, k) => {
          const from = grid(prevEnd + pic.at[k]!);
          const to = k + 1 < pic.frames.length ? grid(prevEnd + pic.at[k + 1]!) : end;
          if (to - from >= 1 / OUT_FPS) videos.push(stillVideo(frame, to - from, join(tmp, `v${i}-${k}.mp4`)));
        });
      } else if (pic.kind === "clip") videos.push(fitVideo(pic.path, len, join(tmp, `v${i}.mp4`), "pingpong"));
      else if (pic.kind === "still") videos.push(stillVideo(pic.path, len, join(tmp, `v${i}.mp4`), { push: true }));
      else videos.push(colorVideo(len, join(tmp, `v${i}.mp4`)));
      audios.push(p.voice ? toWav(p.voice.path, join(tmp, `a${i}.wav`), Math.max(0, len - p.voice.seconds)) : silenceWav(len, join(tmp, `a${i}.wav`)));
      const narration = b.lesson.sections[p.section - 1]!.narration;
      const aligned = p.voice ? await alignment(b, p.section) : null;
      // Only real timestamps beat the script: a transcript without them would put its own
      // (possibly wrong or empty) text in place of the known narration.
      const timed = aligned && ((aligned.words?.length ?? 0) > 0 || (aligned.segments?.length ?? 0) > 0);
      cues.push(...(timed ? cuesFor(aligned, p.voice!.seconds, prevEnd) : fromText(narration, p.voice?.seconds ?? len - 0.6, prevEnd)));
      prevEnd = end;
    }
    const picture = concatVideos(videos, join(tmp, "picture.mp4"), tmp);
    const voice = concatAudio(audios, join(tmp, "voice.wav"), tmp);
    await writeFile(srt, toSrt(cues));
    burned = mux(picture, voice, out, { srt: cues.length ? srt : undefined, burn: opts.burn }).burned;
  });
  const secs = probeDuration(out);
  b.log(`\n${out}: ${secs.toFixed(1)} s, ${parts.length} sections${opts.draft ? " (draft: gaps filled)" : ""}. Captions ${burned ? "burned in" : `as a subtitle track and ${srt}`}.`);
  if (opts.gif) b.log(`GIF: ${makeGif(out, join(b.dir, `${base}.gif`), { width: 480, seconds: Math.min(12, secs) })}`);
  return { video: out, srt, seconds: secs, burned };
}

// Status

export async function status(b: Build): Promise<string[]> {
  const lines = [`${b.name}: "${b.lesson.title}", ${b.lesson.sections.length} sections`];
  for (const n of sectionNumbers(b)) {
    const s = b.lesson.sections[n - 1]!;
    const voice = (await voicePath(b, n)) ? "voiced" : "no voice";
    const what = s.visual.kind === "diagram"
      ? `diagram (free)`
      : `scene: still ${(await stillPath(b, n)) ? "yes" : "no"}, clip ${(await clipPath(b, n)) ? "yes" : "no"}`;
    lines.push(`  ${n}. ${s.heading || "Untitled"}: ${what}, ${voice}`);
  }
  const t = await ledgerTotals(b.store.ledger);
  lines.push(`  spent so far: ${money(t.usd)} over ${t.calls} paid calls (${Object.entries(t.byKind).map(([k, v]) => `${k} ${money(v)}`).join(", ") || "none"})`);
  return lines;
}
