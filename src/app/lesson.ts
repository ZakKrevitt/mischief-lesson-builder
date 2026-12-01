/**
 * lesson.ts: the pure parts, with no I/O: the lesson format, the prompt that writes
 * it, the checks on it, the SVG clean-up and step frames, and the timing.
 */

import { splitSentences } from "../lib/captions.ts";

export interface DiagramVisual {
  kind: "diagram";
  /** A complete SVG, viewBox 0 0 1280 720. Groups with data-step="1", "2", ... appear in that order. */
  svg: string;
}

export interface SceneVisual {
  kind: "scene";
  /** What the 16:9 still shows. */
  image: string;
  /** What moves in the mischief clip. */
  motion: string;
}

export interface Section {
  heading: string;
  narration: string;
  visual: DiagramVisual | SceneVisual;
}

export interface Lesson {
  title: string;
  topic: string;
  audience: string;
  /** The look of every scene still. Diagrams have their own clean look. */
  style: string;
  sections: Section[];
}

export const MAX_SECTIONS = 10;
export const MAX_STEPS = 6;
/** Words per second of a calm narration, for estimates before the voice exists. */
export const WORDS_PER_SECOND = 2.5;
/** The font list every diagram uses. Upright sans faces that ship with macOS, Windows and most Linux. */
export const DIAGRAM_FONTS = "Inter, 'Helvetica Neue', Helvetica, Arial, 'DejaVu Sans', sans-serif";

export function lessonMessages(topic: string, audience: string, sections: number, style: string) {
  return [
    {
      role: "system" as const,
      content: [
        "You write short narrated video lessons. Reply with one JSON object and nothing else:",
        '{"title": string, "sections": [{"heading": string, "narration": string, "visual": {"kind": "diagram", "svg": string} | {"kind": "scene", "image": string, "motion": string}}]}',
        "Rules:",
        `- ${sections} sections, 1 to 3 minutes in all. Each narration is 2 to 4 plain spoken sentences. Only facts you are sure of; no dates or numbers you cannot stand behind.`,
        "- Most sections teach with a diagram. Use a scene only to open, to close, or to show what a thing looks like; never to explain how it works.",
        "- diagram.svg: a complete SVG with viewBox=\"0 0 1280 720\", a full-size background rect first, flat shapes, strokes 3 px or more, text 28 px or larger, at most 12 words of labels, upright text only, no images, no links, no scripts, no filters.",
        `- Reveal the diagram in the order the narration explains it: wrap each part in <g data-step="1">, <g data-step="2">, ... up to ${MAX_STEPS}. Parts without data-step show from the start.`,
        "- scene.image: a 16:9 picture of a real place, object or process, as a wide shot with room to move. No text, no lettering, no real people's faces.",
        "- scene.motion: one sentence: a slow camera move and what moves in the scene. No cuts.",
      ].join("\n"),
    },
    { role: "user" as const, content: `Topic: ${topic}\nAudience: ${audience}\nThe look of every scene image (do not repeat it in image): ${style}` },
  ];
}

/** Checks a lesson from the model or a hand edit, and cleans every diagram. Throws with every problem listed. */
export function validateLesson(x: unknown, defaults: { topic?: string; audience?: string; style: string }): Lesson {
  const l = x as Partial<Lesson>;
  if (!l || typeof l !== "object" || !Array.isArray(l.sections)) throw new Error("lesson.json needs a sections list.");
  const errors: string[] = [];
  if (l.sections.length === 0) errors.push("there are no sections");
  if (l.sections.length > MAX_SECTIONS) errors.push(`${l.sections.length} sections; at most ${MAX_SECTIONS}`);
  const sections: Section[] = [];
  l.sections.forEach((s, i) => {
    const n = i + 1;
    const where = `section ${n}`;
    if (typeof s?.narration !== "string" || !s.narration.trim()) errors.push(`${where}: narration is missing`);
    const v = s?.visual as unknown as { kind?: string; svg?: unknown; image?: unknown; motion?: unknown } | undefined;
    if (v?.kind === "diagram") {
      try {
        sections.push({ heading: String(s.heading ?? ""), narration: String(s.narration ?? "").trim(), visual: { kind: "diagram", svg: cleanSvg(String(v.svg ?? "")) } });
      } catch (e) {
        errors.push(`${where}: ${(e as Error).message}`);
      }
    } else if (v?.kind === "scene") {
      for (const key of ["image", "motion"] as const) if (typeof v[key] !== "string" || !(v[key] as string).trim()) errors.push(`${where}: scene ${key} is missing`);
      sections.push({ heading: String(s.heading ?? ""), narration: String(s.narration ?? "").trim(), visual: { kind: "scene", image: String(v.image ?? "").trim(), motion: String(v.motion ?? "").trim() } });
    } else errors.push(`${where}: visual.kind must be "diagram" or "scene"`);
  });
  if (errors.length) throw new Error(`lesson.json has problems:\n- ${errors.join("\n- ")}`);
  const text = (v: unknown, d = "") => (typeof v === "string" && v.trim() ? v.trim() : d);
  return {
    title: text(l.title, "Lesson"),
    topic: text(l.topic, defaults.topic ?? ""),
    audience: text(l.audience, defaults.audience ?? ""),
    style: text(l.style, defaults.style),
    sections,
  };
}

/**
 * Makes model-written SVG safe and consistent to render: refuses scripts, external
 * links, embedded images and foreignObject; sets one upright font list everywhere;
 * turns any italic or oblique text upright. The viewBox must be 16:9.
 */
export function cleanSvg(svg: string): string {
  let s = svg.trim().replace(/^```(?:svg|xml)?\s*|\s*```$/g, "").trim();
  s = s.replace(/^<\?xml[^>]*>\s*/, "");
  if (!/^<svg[\s>]/i.test(s) || !/<\/svg>\s*$/i.test(s)) throw new Error("svg must be one <svg>...</svg> element");
  const banned: [RegExp, string][] = [
    [/<script/i, "a script"],
    [/<foreignObject/i, "foreignObject"],
    [/<image[\s>]/i, "an embedded image (draw it with shapes)"],
    [/(?:href|src)\s*=\s*["']\s*(?:https?:|file:|data:|\/\/)/i, "an external link"],
    [/url\(\s*["']?\s*(?:https?:|file:|data:|\/\/)/i, "an external url()"],
    [/@import/i, "a CSS @import"],
    [/\son[a-z]+\s*=/i, "an event handler"],
  ];
  for (const [re, what] of banned) if (re.test(s)) throw new Error(`svg contains ${what}`);
  const vb = s.match(/viewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)\s*["']/i);
  if (!vb) throw new Error('svg needs viewBox="0 0 1280 720"');
  const [w, h] = [Number(vb[3]), Number(vb[4])];
  if (!(w > 0 && h > 0) || Math.abs(w / h - 16 / 9) > 0.02) throw new Error(`svg viewBox is ${w}x${h}; it must be 16:9 (0 0 1280 720)`);
  s = s.replace(/\sfont-family\s*=\s*("[^"]*"|'[^']*')/gi, "");
  s = s.replace(/font-family\s*:\s*(?:'[^']*'|[^;"'}<>])*;?/gi, "");
  s = s.replace(/font-style\s*=\s*["'](?:italic|oblique)[^"']*["']/gi, 'font-style="normal"');
  s = s.replace(/font-style\s*:\s*(?:italic|oblique)[^;"'}]*/gi, "font-style:normal");
  s = s.replace(/<svg\b/i, `<svg font-family="${DIAGRAM_FONTS.replace(/"/g, "'")}"`);
  if (!/\sxmlns\s*=/.test(s)) s = s.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return s;
}

/** The step numbers used in an SVG, sorted. Empty when the whole diagram shows at once. */
export function stepsOf(svg: string): number[] {
  const nums = [...svg.matchAll(/data-step\s*=\s*["'](\d+)["']/g)].map((m) => Number(m[1]));
  return [...new Set(nums)].filter((n) => n >= 1).sort((a, b) => a - b);
}

/** The SVG as it looks once `step` has been revealed: later steps are hidden. */
export function svgAtStep(svg: string, step: number): string {
  // Hide whole opening tags of later steps, replacing any display they already set:
  // a second display attribute would be invalid XML.
  return svg.replace(/<([A-Za-z][\w:-]*)(\s[^>]*?\bdata-step\s*=\s*["'](\d+)["'][^>]*?)(\/?)>/g, (m, tag, attrs, n, slash) =>
    Number(n) > step ? `<${tag}${attrs.replace(/\sdisplay\s*=\s*("[^"]*"|'[^']*')/g, "")} display="none"${slash}>` : m,
  );
}

/**
 * When each step appears, in seconds from the start of the section. Steps follow the
 * narration: with as many sentences as steps or more, step k appears as sentence k
 * starts (the last steps share the last sentences); otherwise they are spread evenly.
 */
export function revealTimes(narration: string, steps: number, length: number): number[] {
  if (steps <= 1) return [0];
  const sentences = splitSentences(narration);
  if (sentences.length >= steps) {
    const total = sentences.reduce((a, p) => a + p.length, 0) || 1;
    const starts: number[] = [];
    let acc = 0;
    for (const p of sentences) {
      starts.push((length * acc) / total);
      acc += p.length;
    }
    return Array.from({ length: steps }, (_, k) => starts[Math.round((k * (sentences.length - 1)) / (steps - 1))]!);
  }
  return Array.from({ length: steps }, (_, k) => (length * k) / steps);
}

export const stillPrompt = (lesson: Lesson, s: SceneVisual) =>
  `${lesson.style.trim().replace(/\.$/, "")}. ${s.image.trim().replace(/\.$/, "")}. Wide 16:9 frame. No text, no lettering, no logos, no real people.`;

/** Seconds a section runs: its narration plus a short breath, or a reading-time guess before the voice exists. */
export function sectionLength(narration: string, voiceSeconds: number | null): number {
  if (voiceSeconds !== null) return voiceSeconds + 0.6;
  const words = narration.split(/\s+/).filter(Boolean).length;
  return Math.max(3, words / WORDS_PER_SECOND + 0.6);
}
