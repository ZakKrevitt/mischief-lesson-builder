/**
 * The smallest real run: the sample lesson's diagrams (free) and one scene, as one
 * still and one 3 s 480p clip.
 *
 *   npm run test-run                 section 1 of samples/lesson.json
 *   npm run test-run -- --section 5  the other scene
 *
 * About $0.155 (a still about $0.14, a 3 s 480p clip $0.015). It uses the hand-written
 * samples/lesson.json, so it needs no chat call, and no voice. Cached: a second run is free.
 * Writes media/sample-diagram.png, media/sample-section<N>.jpg, .mp4 and .gif, and
 * appends the costs to media/runs.jsonl. Also writes a silent draft of the whole
 * lesson to runs/sample/draft.mp4 (free), with the diagrams revealed in time.
 */

import { existsSync } from "node:fs";
import { appendFile, copyFile, mkdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { ledgerTotals, money, seconds } from "../src/lib/store.ts";
import { ffmpeg, makeGif, requireFfmpeg } from "../src/lib/ffmpeg.ts";
import { assemble, importLesson, makeScenes, makeStills, renderDiagrams, writeReview } from "../src/app/build.ts";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values } = parseArgs({ options: { section: { type: "string", default: "1" }, name: { type: "string", default: "sample" } } });
const n = Number(values.section);
const started = Date.now();
requireFfmpeg();

const b = await importLesson("samples/lesson.json", values.name);
if (b.lesson.sections[n - 1]?.visual.kind !== "scene") throw new Error(`Section ${n} is not a scene. The sample's scenes are sections 1 and 5.`);
const before = (await ledgerTotals(b.store.ledger)).usd ?? 0;
const diagrams = await renderDiagrams(b);
const [still] = await makeStills(b, { sections: [n] });
const [clip] = await makeScenes(b, { sections: [n], duration: 3, resolution: "480p" });
if (clip?.state !== "completed" || !clip.path) throw new Error(`The clip did not finish (${clip?.state}): ${clip?.error ?? ""}`);

await mkdir("media", { recursive: true });
const diagram = [...diagrams.values()][1]?.at(-1) ?? [...diagrams.values()][0]?.at(-1);
if (diagram) await copyFile(diagram, `media/${values.name}-diagram.png`);
const base = `media/${values.name}-section${n}`;
ffmpeg(["-i", still!, "-vf", "scale=1280:-2", "-q:v", "3", `${base}.jpg`]);
await copyFile(clip.path, `${base}.mp4`);
makeGif(clip.path, `${base}.gif`, { width: 480, fps: 12 });
const draft = await assemble(b, { draft: true });
await writeReview(b);
const after = await ledgerTotals(b.store.ledger);
const line = { at: new Date().toISOString(), run: "test-run", section: n, costUsd: after.usd === null ? null : Math.round((after.usd - before) * 1e6) / 1e6, byKind: after.byKind, wallTimeMs: Date.now() - started };
await appendFile("media/runs.jsonl", JSON.stringify(line) + "\n");
console.log(`\n${base}.jpg, .mp4 and .gif written, and a silent draft at ${draft.video}. This run ${money(line.costUsd)}, ${seconds(line.wallTimeMs)}.`);
console.log(`The rest: npm run stills -- ${b.name}, scenes, voice, then assemble.`);
