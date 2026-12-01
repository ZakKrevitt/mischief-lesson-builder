/**
 * config.ts: default models. Each can be changed with an environment variable (in
 * .env) without touching code. Check today's ids with `npm run models` first.
 *
 * Tested by the kit authors: the image model and mischief (see AGENTS.md). The chat,
 * speech and transcription defaults are listed by OpenRouter but marked untested in
 * AGENTS.md until a real run confirms them.
 */

export const config = {
  chatModel: process.env.MISCHIEF_CHAT_MODEL ?? "google/gemini-3.8-flash",
  imageModel: process.env.MISCHIEF_IMAGE_MODEL ?? "google/gemini-3-pro-image",
  speechModel: process.env.MISCHIEF_SPEECH_MODEL ?? "elevenlabs/eleven-v4-turbo",
  /** Voice ids are per model: GET /api/v1/audio/speech/models/<author>/<slug>. */
  voice: process.env.MISCHIEF_VOICE ?? "george",
  transcribeModel: process.env.MISCHIEF_TRANSCRIBE_MODEL ?? "openai/whisper-large-v3",
  /** The look of every scene still. Override per lesson with --style. */
  style:
    process.env.MISCHIEF_STYLE ??
    "Weathered relic look: chalk-white carved stone fused with oxidized green bronze and polished brass trim, muted grey-green, bone white and verdigris with warm brass highlights, soft overcast museum light, drifting dust, monumental and still",
  /** The background drawn behind a diagram that has none of its own. */
  diagramBackground: process.env.MISCHIEF_DIAGRAM_BACKGROUND ?? "#f4f1ea",
  title: "mischief-lesson-builder",
};
