/**
 * The npm run commands. Each paid command prints its estimate first; add --dry-run
 * to see the estimate and stop. Every paid output is cached, so running a command
 * again only pays for what changed.
 */

import "./env.ts";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { estimateCostUsd, type Duration, type Resolution } from "../mischief.ts";
import { ledgerTotals, money, seconds } from "../lib/store.ts";
import { estimateUsd } from "../lib/prices.ts";
import { RUNS_DIR } from "../lib/project.ts";
import { config } from "./config.ts";
import {
  assemble, estimateRemaining, estimateVoice, importLesson, makeScenes, makeStills, makeVoice, openLesson, planLesson, sectionNumbers, status, writeReview, type Build,
} from "./build.ts";


const [command, ...rest] = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: {
    name: { type: "string" },
    audience: { type: "string" },
    sections: { type: "string" },
    style: { type: "string" },
    from: { type: "string" },
    section: { type: "string", multiple: true },
    again: { type: "boolean" },
    duration: { type: "string" },
    resolution: { type: "string" },
    align: { type: "boolean" },
    draft: { type: "boolean" },
    burn: { type: "boolean" },
    gif: { type: "boolean" },
    "retry-failed": { type: "boolean" },
    "dry-run": { type: "boolean" },
  },
});

const started = Date.now();
let opened: { ledger: string; before: number | null } | null = null;
const need = (what: string) => {
  const v = positionals.shift();
  if (!v) throw new Error(`Missing ${what}. See README.md for the commands.`);
  return v;
};
async function track(b: Build): Promise<Build> {
  await trackStore(b.store);
  return b;
}
/** The ledger total before this run spends anything, so the run total is only this run. */
async function trackStore(store: { ledger: string }) {
  opened = { ledger: store.ledger, before: (await ledgerTotals(store.ledger)).usd };
}
const open = async () => track(await openLesson(need("the lesson name")));
const sectionList = () => (values.section ?? []).flatMap((s) => s.split(",")).map(Number);
async function runTotal(): Promise<string> {
  if (!opened) return "";
  const after = (await ledgerTotals(opened.ledger)).usd;
  const spent = after === null || opened.before === null ? null : Math.round((after - opened.before) * 1e6) / 1e6;
  return `this run ${money(spent)}, lesson total ${money(after)}, `;
}

async function review(b: Build) {
  const page = await writeReview(b);
  const est = await estimateRemaining(b);
  console.log(`Review page: ${page}\nRead the script and every diagram before paying for anything else. Still to pay for: about ${money(est.total)}.`);
}

async function main() {
  switch (command) {
    case "plan": {
      if (values.from) {
        const b = await track(await importLesson(values.from, values.name ?? need("a lesson name (--name)")));
        console.log(`lesson.json: ${b.lesson.sections.length} sections from ${values.from}.`);
        await review(b);
        return;
      }
      const topic = need('a topic, in quotes');
      console.log(`Plan: one ${config.chatModel} call, usually under $0.01.`);
      if (values["dry-run"]) return;
      const b = await planLesson(topic, { name: values.name, audience: values.audience, sections: values.sections ? Number(values.sections) : undefined, style: values.style, onStore: trackStore });
      console.log(`\nScript written to ${b.dir}/lesson.json: "${b.lesson.title}", ${b.lesson.sections.length} sections. Edit it freely.`);
      await review(b);
      return;
    }
    case "review": {
      await review(await open());
      return;
    }
    case "stills": {
      const b = await open();
      const n = sectionNumbers(b, sectionList(), "scene").length;
      const perStill = estimateUsd(config.imageModel, { images: 1 });
      console.log(`Stills: ${n} scene sections with ${config.imageModel}, about ${money(perStill === null ? null : perStill * n)} before cached ones.`);
      if (values["dry-run"]) return;
      await makeStills(b, { sections: sectionList(), again: values.again });
      console.log(`Next: npm run scenes -- ${b.name}`);
      return;
    }
    case "scenes": {
      const b = await open();
      const duration = Number(values.duration ?? 5) as Duration;
      const resolution = (values.resolution ?? "480p") as Resolution;
      const n = sectionNumbers(b, sectionList(), "scene").length;
      console.log(`Scenes: ${n} mischief clips, ${duration} s at ${resolution}, about ${money(n * estimateCostUsd(duration, resolution))} before cached ones.`);
      if (values["dry-run"]) return;
      const results = await makeScenes(b, { sections: sectionList(), duration, resolution, retryFailed: values["retry-failed"] });
      const unfinished = results.filter((r) => r.state !== "completed");
      if (unfinished.length) {
        console.log(`${unfinished.length} of ${results.length} scenes not made (see above). Finished ones are kept; run npm run scenes -- ${b.name} again to finish the rest.`);
        process.exitCode = 1;
        return;
      }
      console.log(`Next: npm run voice -- ${b.name}`);
      return;
    }
    case "voice": {
      const b = await open();
      const secs = sectionNumbers(b, sectionList());
      console.log(`Voice: ${secs.length} sections with ${config.speechModel} (${config.voice}), about ${money(estimateVoice(b, secs))} before cached ones${values.align ? `, plus word timing with ${config.transcribeModel}, a fraction of a cent` : ""}.`);
      if (values["dry-run"]) return;
      const out = await makeVoice(b, { sections: sectionList(), align: values.align });
      console.log(`Narration: ${out.reduce((a, o) => a + o.seconds, 0).toFixed(1)} s. Next: npm run assemble -- ${b.name}`);
      return;
    }
    case "assemble": {
      const b = await open();
      await assemble(b, { burn: values.burn, gif: values.gif, draft: values.draft });
      return;
    }
    case "status": {
      console.log((await status(await open())).join("\n"));
      return;
    }
    case "projects": {
      const dirs = existsSync(RUNS_DIR) ? (await readdir(RUNS_DIR, { withFileTypes: true })).filter((d) => d.isDirectory() && /^[a-z0-9]/.test(d.name)) : [];
      for (const { name } of dirs) {
        const b = await openLesson(name, () => {}).catch(() => null);
        if (!b) continue;
        console.log(`${name}: "${b.lesson.title}", ${b.lesson.sections.length} sections, ${money((await ledgerTotals(b.store.ledger)).usd)} spent`);
      }
      return;
    }
    default:
      throw new Error(`Unknown command "${command ?? ""}". Commands: plan, review, stills, scenes, voice, assemble, status, projects.`);
  }
}

main()
  .then(async () => console.log(`(${await runTotal()}${seconds(Date.now() - started)})`))
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    if (opened) console.error(`(${await runTotal()}${seconds(Date.now() - started)})`);
    process.exitCode = 1;
  });
