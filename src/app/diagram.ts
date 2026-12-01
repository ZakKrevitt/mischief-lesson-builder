/**
 * diagram.ts: renders a lesson diagram's SVG to 1280x720 PNGs, one per reveal step.
 * Free and local: no model ever draws a label or a number.
 */

import { Resvg } from "@resvg/resvg-js";
import { OUT_SIZE } from "../lib/ffmpeg.ts";
import { config } from "./config.ts";
import { stepsOf, svgAtStep } from "./lesson.ts";

export function renderSvg(svg: string): Uint8Array {
  const r = new Resvg(svg, {
    fitTo: { mode: "width", value: OUT_SIZE[0] },
    background: config.diagramBackground,
    font: { loadSystemFonts: true, defaultFontFamily: process.platform === "darwin" ? "Helvetica" : process.platform === "win32" ? "Arial" : "DejaVu Sans" },
  });
  return r.render().asPng();
}

/** One PNG per step (just one when the SVG has no data-step groups), in reveal order. */
export function renderSteps(svg: string): { step: number; png: Uint8Array }[] {
  const steps = stepsOf(svg);
  if (steps.length === 0) return [{ step: 0, png: renderSvg(svg) }];
  return steps.map((step) => ({ step, png: renderSvg(svgAtStep(svg, step)) }));
}
