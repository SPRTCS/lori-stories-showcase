/**
 * Read-along: which word is being spoken right now? (Lori Stories 2.0)
 *
 * What: the voice provider returns start and end times per character. The server turns them
 * into word timings with offsets into the story text; the app looks up the current word
 * while the audio plays, and the other way round when a sentence is tapped.
 *
 * Why it is interesting: long stories are voiced in several chunks, so times and character
 * offsets have to be shifted for every chunk, and the spoken title must not shift the text.
 * The result is stored as one flat number array, which keeps lookups a plain binary search.
 *
 * Excerpt from three files; the marked part runs inside a server action.
 */

// ---------- Server: characters to words ----------

export type Alignment = {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
};

/**
 * Converts an ElevenLabs alignment for `chunkText` into word timings.
 * Returns words with char offsets relative to `chunkText` and times in ms (relative to the chunk).
 */
export function wordsFromAlignment(
  chunkTextValue: string,
  alignment: Alignment,
): { startMs: number; endMs: number; charStart: number; charEnd: number }[] {
  const chars = alignment.characters;
  const starts = alignment.character_start_times_seconds;
  const ends = alignment.character_end_times_seconds;
  const words: { startMs: number; endMs: number; charStart: number; charEnd: number }[] = [];
  let cursor = 0;
  let i = 0;
  while (i < chars.length) {
    if (/^\s*$/.test(chars[i] ?? "")) {
      i++;
      continue;
    }
    const first = i;
    let word = "";
    while (i < chars.length && !/^\s*$/.test(chars[i] ?? "")) {
      word += chars[i];
      i++;
    }
    const last = i - 1;
    const pos = chunkTextValue.indexOf(word, cursor);
    if (pos < 0 || pos - cursor > 200) continue; // alignment text diverged; skip this word
    cursor = pos + word.length;
    words.push({
      startMs: Math.round((starts[first] ?? 0) * 1000),
      endMs: Math.round((ends[last] ?? starts[first] ?? 0) * 1000),
      charStart: pos,
      charEnd: pos + word.length,
    });
  }
  return words;
}

/** Duration of a CBR 128 kbit/s MP3 in ms. */
export function mp3DurationMs(byteLength: number): number {
  return Math.round((byteLength * 8) / 128);
}

// ---------- Server: stitching chunks (inside the makeAudio action) ----------

export async function voiceStory(job: { title: string; text: string }, voiceId: string) {
  const prefix = `${job.title}${/[.!?…]$/.test(job.title) ? "" : "."}\n\n`;
  const full = prefix + job.text;
  const chunks = chunkText(full);
  const parts: Uint8Array[] = [];
  const flat: number[] = [];
  let offsetMs = 0;
  for (const [i, { start, end }] of chunks.entries()) {
    const chunk = full.slice(start, end);
    const { audio, alignment } = await ttsWithTimestamps({
      voiceId,
      text: chunk,
      previousText: i > 0 ? full.slice(Math.max(0, start - 1000), start) : undefined,
      nextText: i < chunks.length - 1 ? full.slice(end, end + 1000) : undefined,
    });
    if (alignment) {
      for (const w of wordsFromAlignment(chunk, alignment)) {
        const absStart = start + w.charStart;
        if (absStart < prefix.length) continue; // title
        flat.push(offsetMs + w.startMs, offsetMs + w.endMs, absStart - prefix.length, start + w.charEnd - prefix.length);
      }
    }
    offsetMs += mp3DurationMs(audio.length);
    parts.push(audio);
  }
  return { parts, words: flat, durationSec: Math.round(offsetMs / 1000) };
}

// ---------- App: time to word, and back ----------

/** Index into the flat timings array (4 numbers per word) of the word spoken at `ms`, or -1. */
export function wordAt(timings: number[], ms: number): number {
  const n = Math.floor(timings.length / 4);
  if (n === 0 || ms < timings[0]!) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (timings[mid * 4]! <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function wordRange(timings: number[], index: number): { start: number; end: number } | null {
  if (index < 0) return null;
  return { start: timings[index * 4 + 2]!, end: timings[index * 4 + 3]! };
}

/** Playback time (seconds) where a character offset is spoken, for tap-to-seek in the text. */
export function timeForChar(timings: number[], char: number): number | null {
  const n = Math.floor(timings.length / 4);
  for (let i = 0; i < n; i++) {
    if (timings[i * 4 + 3]! >= char) return timings[i * 4]! / 1000;
  }
  return null;
}
