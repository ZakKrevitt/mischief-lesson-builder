// Offline tests: the lesson checks, SVG clean-up, reveal timing, the diagram
// renderer, and the whole pipeline against the fake OpenRouter, including the real
// ffmpeg assembly.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFake, useFake, type Fake } from "./fake-openrouter.ts";

const runs = await mkdtemp(join(tmpdir(), "lesson-runs-"));
process.env.MISCHIEF_RUNS_DIR = runs;
const build = await import("../src/app/build.ts");
const { cleanSvg, stepsOf, svgAtStep, revealTimes, validateLesson, sectionLength } = await import("../src/app/lesson.ts");
const { renderSteps } = await import("../src/app/diagram.ts");
const { ledgerTotals } = await import("../src/lib/store.ts");

const sample = JSON.parse(await readFile("samples/lesson.json", "utf8"));
let fake: Fake;
const quiet = () => {};
before(async () => {
  fake = await startFake({ chat: () => ({ title: "Planned", sections: sample.sections.slice(0, 3) }) });
  useFake(fake);
});
after(() => fake.close());

const box = (inner: string, vb = "0 0 1280 720") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">${inner}</svg>`;

test("cleanSvg refuses unsafe or off-shape SVG and forces one upright font list", () => {
  assert.throws(() => cleanSvg(box("<script>alert(1)</script>")), /script/);
  assert.throws(() => cleanSvg(box('<image href="https://x.test/a.png"/>')), /embedded image/);
  assert.throws(() => cleanSvg(box('<use href="https://x.test/a.svg#b"/>')), /external link/);
  assert.throws(() => cleanSvg(box('<rect style="fill:url(https://x.test/p)"/>')), /external url/);
  assert.throws(() => cleanSvg(box("", "0 0 800 800")), /16:9/);
  assert.throws(() => cleanSvg("<div></div>"), /one <svg>/);
  const s = cleanSvg("```svg\n" + box(`<style>.a{font-family:'JetBrains Mono', monospace;font-style:italic}</style><text font-family="Comic Sans" font-style="oblique" class="a">Hi</text>`) + "\n```");
  assert.doesNotMatch(s, /JetBrains|Comic Sans|italic|oblique/);
  assert.match(s, /^<svg font-family="Inter, 'Helvetica Neue'/);
  assert.match(s, /font-style:normal/);
});

test("steps: data-step groups are found, and later steps are hidden", () => {
  const svg = box('<g data-step="2"><rect/></g><g data-step="1"><circle/></g><g data-step="3"/><path/>');
  assert.deepEqual(stepsOf(svg), [1, 2, 3]);
  const at1 = svgAtStep(svg, 1);
  assert.match(at1, /data-step="2" display="none"/);
  assert.match(at1, /data-step="3" display="none"/);
  assert.doesNotMatch(at1, /data-step="1" display/);
  assert.deepEqual(stepsOf(box("<rect/>")), []);
  // A group that already sets display gets it replaced, never doubled (invalid XML).
  const shown = svgAtStep(box(`<g data-step="2" display="inline"><rect/></g><rect data-step='3' display='block'/>`), 1);
  assert.match(shown, /<g data-step="2" display="none">/);
  assert.match(shown, /<rect data-step='3' display="none"\/>/);
  assert.doesNotMatch(shown, /inline|block/);
});

test("revealTimes follows sentences, or spreads evenly when there are fewer sentences than steps", () => {
  assert.deepEqual(revealTimes("One. Two. Three.", 1, 9), [0]);
  const t = revealTimes("Aaaa. Bbbb. Cccc.", 3, 9);
  assert.deepEqual(t.map((x) => Math.round(x)), [0, 3, 6]);
  assert.deepEqual(revealTimes("Just one sentence here.", 4, 8), [0, 2, 4, 6]);
  const five = revealTimes("A. B. C. D. E.", 3, 10);
  assert.equal(five.length, 3);
  assert.equal(five[0], 0);
  assert.ok(five[1]! < five[2]!);
});

test("validateLesson lists every problem by section", () => {
  assert.throws(
    () => validateLesson({ sections: [{ narration: "", visual: { kind: "scene", image: "x" } }, { narration: "x", visual: { kind: "chart" } }, { narration: "y", visual: { kind: "diagram", svg: "<svg viewBox='0 0 4 3'></svg>" } }] }, { style: "s" }),
    /section 1: narration is missing[\s\S]*section 1: scene motion is missing[\s\S]*section 2: visual.kind[\s\S]*section 3: svg viewBox is 4x3/,
  );
  const l = validateLesson(sample, { style: "default style" });
  assert.equal(l.sections.length, 5);
  assert.equal(l.style, sample.style);
  assert.equal(sectionLength("one two three four five", null), 3);
  assert.equal(sectionLength("x", 4), 4.6);
});

test("the sample's diagrams render to 1280x720 PNGs, one per step", () => {
  const l = validateLesson(sample, { style: "s" });
  for (const s of l.sections) {
    if (s.visual.kind !== "diagram") continue;
    const frames = renderSteps(s.visual.svg);
    assert.equal(frames.length, 3);
    for (const { png } of frames) {
      assert.equal(png.subarray(1, 4).toString(), "PNG");
      const view = Buffer.from(png);
      assert.deepEqual([view.readUInt32BE(16), view.readUInt32BE(20)], [1280, 720]);
    }
    assert.notDeepEqual(frames[0]!.png, frames[2]!.png, "later steps add to the picture");
  }
});

test("the whole pipeline: plan, review, stills, scenes, voice with timing, assemble", async () => {
  const b = await build.planLesson("How water clocks work", { name: "e2e", log: quiet });
  assert.equal(b.lesson.title, "Planned");
  assert.equal(b.lesson.sections.length, 3);
  const asked = fake.requests.find((r) => r.path === "/api/v1/chat/completions")!.body.messages;
  assert.match(asked[0].content, /data-step/);
  assert.match(asked[1].content, /Topic: How water clocks work/);

  const page = await build.writeReview(b);
  const html = await readFile(page, "utf8");
  assert.match(html, /diagrams\/section-2-step-3\.png/);
  assert.match(html, /Check every fact/);
  assert.ok(existsSync(join(b.dir, "diagrams", "section-3-step-1.png")));

  await assert.rejects(build.assemble(b), /Not ready to assemble[\s\S]*section 1 has no voice[\s\S]*section 1 has no scene clip/);
  const draft = await build.assemble(b, { draft: true });
  assert.ok(existsSync(draft.video));
  assert.equal(fake.requests.filter((r) => r.method === "POST").length, 1, "review and draft are free");

  await build.makeStills(b);
  const imagePrompt = fake.requests.filter((r) => r.body?.modalities?.includes("image")).at(-1)!.body.messages[0].content;
  assert.match(imagePrompt, /Weathered relic look[\s\S]*water clock vessel[\s\S]*no real people/);
  await build.makeScenes(b);
  await build.makeVoice(b, { align: true });
  const out = await build.assemble(b, { gif: true });

  const voices = await Promise.all([1, 2, 3].map((n) => build.voicePath(b, n)));
  const voiceSecs = voices.map((p) => Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p!], { encoding: "utf8" }).stdout));
  const expected = Math.round(voiceSecs.reduce((a, s) => a + s + 0.6, 0) * 24) / 24;
  assert.ok(Math.abs(out.seconds - expected) < 0.15, `${out.seconds} vs ${expected}`);
  const streams = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", out.video], { encoding: "utf8" }).stdout;
  assert.match(streams, /video[\s\S]*audio[\s\S]*subtitle/);
  assert.match(await readFile(out.srt, "utf8"), /^1\n00:00:00,000 --> /);
  assert.ok(existsSync(join(b.dir, "lesson.gif")));

  // Everything again: nothing new is paid for.
  const calls = fake.requests.length;
  await build.makeStills(b);
  await build.makeScenes(b);
  await build.makeVoice(b, { align: true });
  const paid = new Set(["/api/v1/chat/completions", "/api/v1/audio/transcriptions", "/api/v1/audio/speech", "/api/v1/videos"]);
  assert.equal(fake.requests.slice(calls).filter((r) => r.method === "POST" && paid.has(r.path)).length, 0);

  // Editing one narration re-voices only that section.
  const lessonFile = join(b.dir, "lesson.json");
  const edited = JSON.parse(await readFile(lessonFile, "utf8"));
  edited.sections[1].narration += " One more sentence.";
  await (await import("node:fs/promises")).writeFile(lessonFile, JSON.stringify(edited));
  const b2 = await build.openLesson("e2e", quiet);
  const before = fake.calls("/api/v1/audio/speech");
  await build.makeVoice(b2);
  assert.equal(fake.calls("/api/v1/audio/speech") - before, 1);

  const lines = await build.status(b2);
  assert.match(lines.join("\n"), /1\. Time from water: scene: still yes, clip yes, voiced[\s\S]*spent so far: \$\d/);
  const total = (await ledgerTotals(b2.store.ledger)).usd;
  assert.ok(total !== null && total > 0.15);
});

test("CLI: --dry-run prints the estimate and spends nothing; plan --from imports a file", () => {
  const env = { ...process.env };
  const run = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", "src/app/cli.ts", ...args], { encoding: "utf8", env });
  const before = fake.requests.length;
  const imp = run("plan", "--from", "samples/lesson.json", "--name", "cli");
  assert.equal(imp.status, 0, imp.stderr);
  assert.match(imp.stdout, /5 sections from samples\/lesson\.json[\s\S]*Review page/);
  const dry = run("scenes", "cli", "--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Scenes: 2 mischief clips, 5 s at 480p, about \$0\.050/);
  assert.equal(fake.requests.length, before);
});

test("CLI: .env is loaded before the config is read", async () => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const cwd = await mkdtemp(join(tmpdir(), "lesson-env-"));
  await writeFile(join(cwd, ".env"), `MISCHIEF_VOICE=sarah\nMISCHIEF_RUNS_DIR=${runs}\n`);
  const env = { ...process.env };
  delete env.MISCHIEF_VOICE;
  delete env.MISCHIEF_RUNS_DIR;
  const tsx = join(process.cwd(), "node_modules", "tsx", "dist", "esm", "index.mjs");
  const res = spawnSync(process.execPath, ["--import", tsx, join(process.cwd(), "src/app/cli.ts"), "voice", "cli", "--dry-run"], { encoding: "utf8", env, cwd });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\(sarah\)/);
});

test("CLI: a failed clip makes the command exit 1, with no next step", async () => {
  const { spawn } = await import("node:child_process");
  fake.failNext("/api/v1/videos", 401);
  const child = spawn(process.execPath, ["--import", "tsx", "src/app/cli.ts", "scenes", "e2e", "--duration", "3"], { env: process.env });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const code = await new Promise<number | null>((r) => child.on("close", r));
  assert.equal(code, 1, out);
  assert.match(out, /1 of 1 scenes not made \(see above\)/);
  assert.doesNotMatch(out, /Next:/);
});

test("captions use the script when alignment came back without timestamps", async () => {
  const untimed = await startFake({ transcribe: () => ({ text: "garbled words", usage: { cost: 0.0001 } }) });
  useFake(untimed);
  try {
    const { writeFile: wf } = await import("node:fs/promises");
    const file = join(tmpdir(), `untimed-${process.pid}.json`);
    await wf(file, JSON.stringify({ ...sample, sections: sample.sections.slice(1, 2) }));
    const b = await build.importLesson(file, "untimed", quiet);
    await build.makeVoice(b, { align: true });
    const out = await build.assemble(b, { draft: true });
    const srt = await readFile(out.srt, "utf8");
    assert.doesNotMatch(srt, /garbled/);
    assert.match(srt, /The oldest kind is a vessel filled with water\./);
  } finally {
    await untimed.close();
    useFake(fake);
  }
});

test("CLI: plan reports what the plan call cost in this run", async () => {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, ["--import", "tsx", "src/app/cli.ts", "plan", "How sundials work", "--name", "plancost"], { env: process.env });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  assert.equal(await new Promise((r) => child.on("close", r)), 0, out);
  const m = out.match(/this run (\$[\d.]+), lesson total (\$[\d.]+)/);
  assert.ok(m, out);
  assert.equal(m[1], m[2], "a new lesson's whole total is this run's");
  assert.notEqual(m[1], "$0.000");
});
