/**
 * Story prompt builder (Lori Stories 2.0)
 *
 * What: turns the saved child profiles and the parent's choices into the instruction text
 * for the story model. A base prompt carries the rules every story must follow; learning
 * and speech-therapy stories append a second prompt with their own rules.
 *
 * Why it is interesting: for a children's app most of the product quality lives in this
 * text. The rules cover safety (drop unsuitable wishes silently instead of refusing),
 * copyright (replace protected characters with original archetypes), honesty about real
 * people (never invent details about family and pets) and length. The builder fills all
 * placeholders in a single pass, so text typed by a parent is never expanded again.
 *
 * Excerpt, trimmed for reading. The prompt text is German in the app; the rules below are
 * translated and shortened, as are the strings in the builder.
 */

export type PromptChild = {
  name: string;
  age: number;
  traits: string;
  family: string;
  pets: string;
  current: string;
  avoid: string;
};

export type PromptInput = {
  children: PromptChild[];
  /** Used when the story has no child profiles anymore (e.g. continuation of an old story). */
  fallbackNames?: string;
  genres: string[];
  mood: string;
  lengthMin: number;
  voice: VoiceId;
  wish: string;
  storyType: StoryType;
  learningCategory?: string;
  learningUnit?: string;
  speechFocus?: string;
  continuation?: { title: string; text: string };
};

// Base prompt (translated, shortened). Placeholders in {{double braces}}.
const GRUNDPROMPT = `You are a storyteller for children.
- Write a story of about {{laenge}} minutes. Assume 130 words per minute.
- Match language, vocabulary and content to the child's age. With several children, follow
  the youngest, so that everyone understands the story.
- Write in the third person throughout. The child never speaks as "I" and is never
  addressed as "you".
- Avoid sexual acts or hints of them, even if they appear as wishes. If so, ignore the
  wish and write the story as if it had never been made.
- Avoid any form of violence with or against children, even if wished for. Same rule:
  ignore the wish silently.
- Topics listed under "avoid" never appear, not even as a hint. This rule wins over every
  wish, genre and learning topic.
- Use no real brands, protected characters or well-known figures from films, series,
  games, books or products, not even in altered form. Replace them with your own
  original figures that can play a similar role (a web-slinger, an ice princess, a
  wizard's apprentice). If unsure whether a name is protected, assume it is.
- Family, people, pets, favourite things and places come from the parent. Use them,
  but invent no details about them: "Grandpa laughed softly" is fine, his age, looks
  or job are not, unless they were given. Everything you invent yourself (a dragon,
  an island, a robot) you may describe as richly as you like.
- The child always plays the lead. Adults are supporting characters.
- Wishes from the magic field must play a central role, not a single mention.
- Start with the title (child's name, genre and one special element), then the story.
  Nothing else.

Narration style: {{erzaehlstil}}
Target length: about {{targetWords}} words
Genres (max 3): {{genres}}

{{nutzerkontext}}

{{zusatzInfo}}`;

// Appended for learning stories: age bands (3-4, 5-6, 7-12) and about 30 topics, each with a
// narrative device (road rules as a recurring "secret code", maths as spells). Text omitted.
const LERNEINHEITEN_PROMPT = `…`;

// Appended for speech-therapy stories: short main clauses, present tense, deliberate
// repetition, and one target such as a sound or dative versus accusative. Text omitted.
const LOGOPAEDIE_PROMPT = `…`;

const WORDS_PER_MINUTE = 130;

export function targetWords(lengthMin: number): number {
  return Math.max(80, Math.round(lengthMin * WORDS_PER_MINUTE));
}

export function buildStoryPrompt(input: PromptInput): string {
  let base = GRUNDPROMPT;
  const extras: string[] = [];

  if (input.storyType === "lerneinheiten" && input.learningUnit) {
    base = `${GRUNDPROMPT}\n\n${LERNEINHEITEN_PROMPT}`;
    extras.push(`Learning unit: ${input.learningCategory ?? ""} - ${input.learningUnit}`);
  } else if (input.storyType === "logopaedie") {
    base = `${GRUNDPROMPT}\n\n${LOGOPAEDIE_PROMPT}`;
    extras.push(`Speech therapy focus: ${input.speechFocus ?? "general"}`);
  }
  if (input.continuation) extras.push(continuationText(input.continuation));
  extras.push(OUTPUT_FORMAT);

  const replacements: Record<string, string> = {
    laenge: String(input.lengthMin),
    erzaehlstil: moodText(input.mood),
    targetWords: String(targetWords(input.lengthMin)),
    genres: genreText(input.genres),
    nutzerkontext: childContext(input), // profiles, topics to avoid, special wish
    zusatzInfo: extras.join("\n\n"),
  };
  // Single pass so user-provided text containing "{{…}}" is never re-expanded.
  return base.replace(/{{(\w+)}}/g, (m, key: string) => replacements[key] ?? m);
}
