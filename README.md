![Lori Stories: the evening screen with a story suggestion for a child, the audio player, and the reading view on three iPhones](assets/hero.png)

Lori Stories writes a bedtime story for one particular child, with their name, family, pets and wishes, and reads it aloud in a natural voice.

[![App Store](https://img.shields.io/badge/App%20Store%20(DE)-2.0.2-0D96F6?style=flat-square&logo=apple&logoColor=white)](https://apps.apple.com/de/app/lori-stories/id6751772882)
![Platforms](https://img.shields.io/badge/platforms-iPhone%20·%20iPad-lightgrey?style=flat-square)
![Expo](https://img.shields.io/badge/Expo%2057-React%20Native%200.86-000020?style=flat-square&logo=expo&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)

## At a glance

<table>
<tr><td width="150"><strong>Status</strong></td><td>On the German App Store, version 2.0.2. First release 27 January 2026, latest update 28 October 2026. Free download with in-app purchases. German only.</td></tr>
<tr><td width="150"><strong>Role</strong></td><td>Designed and built by Arman Samary: product, prompts, app, backend, App Store release. Built with AI coding agents.</td></tr>
<tr><td width="150"><strong>Stack</strong></td><td>Expo, React Native, TypeScript, expo-router, Zustand; Convex for data, jobs and sign-in; RevenueCat; Google Gemini for text and covers, ElevenLabs for voice</td></tr>
<tr><td width="150"><strong>Size</strong></td><td>About 9.7k lines of TypeScript, 30 automated tests</td></tr>
<tr><td width="150"><strong>Interesting for</strong></td><td>Long-running AI jobs that survive a locked phone, credits that are always refunded correctly, word-level read-along, prompt design for children&#39;s content</td></tr>
</table>

## What it does

- **A story about this child.** Parents describe the child once (name, age, traits, family, pets, topics to avoid) and keep that as a profile. Up to four children can share a story. Each story uses those details, and the model is told not to invent anything about the real people in them.
- **Themes and wishes.** Pick up to three themes or let Lori choose, add a special wish ("Grandma comes along, a unicorn called Flocke"), choose a length and one of three voices.
- **Learning and speech-therapy stories.** Learning stories wrap a topic in the plot: road safety as a secret code, numbers as spells, naming feelings as a superpower. Speech-therapy stories use short sentences in the present tense and repeat a target, such as a sound or dative versus accusative.
- **Listen or read.** The current word is highlighted while the story plays, and tapping a sentence starts playback there. The player has speed control and 15-second skips, the reading view adjustable text size.
- **A library of ready-made stories** to browse and play, next to the child's own.
- **The next chapter.** A finished story can be continued with the same children and characters.
- **Works at bedtime without a connection.** Audio stays on the device after the first listen.

![Lori Stories on an unfolded iPhone Duo: the theme picker with up to three themes and a field for a special wish, and the player showing the story text with the current word highlighted](assets/gallery.png)

*UI shown in German. The child's name and stories in the screenshots are demo data.*

## The hard parts

### 1. A story that arrives even if the phone does not wait

Writing and voicing a story takes minutes. Parents lock the phone or put it away, and iOS stops the app soon after. In 1.x the phone ran the job itself, so an interrupted app meant an interrupted story.

In 2.0 the app only creates a row with the status `writing`. The server does the rest: it streams the text from the model, saves a live draft about once a second so the parent can watch the story appear, then voices it and paints a cover in parallel. A push message says when it is ready. If the first model fails or returns too little, a second one takes over. A cron job looks for jobs older than 15 minutes, ends them and returns the credits. → [`generation.ts`](snippets/generation.ts)

**Trade-off.** Profiles and stories now live on a server instead of only on the phone. That needed accounts, ownership checks and a way to delete everything.

### 2. Credits that are never half charged

A story costs a text credit and, if it is read aloud, audio minutes. Charging, the ledger entry and creating the job happen in one database transaction. If one kind of credit is missing, nothing is charged.

Failures return exactly what was taken. If the text fails, everything comes back. If only the voice fails, the parent keeps the story and gets the minutes back. Because the refund runs only while the job is still open and clears the recorded charge, it cannot happen twice. Purchases are read from RevenueCat by the server and recorded by transaction, so a repeated sync grants nothing new. → [`credits.ts`](snippets/credits.ts)

### 3. Highlighting the word that is being spoken

The voice provider returns a start and end time for every character. The server turns them into word timings with positions in the story text, and the app finds the current word with a binary search while the audio plays.

Long stories are voiced in chunks of up to 9,000 characters, cut at paragraph boundaries, so times and positions have to be shifted for each chunk. The spoken title is not part of the displayed text and must not shift it. Each request also carries the neighbouring text, so the voice does not start every chunk as if it were a new story. → [`read-along.ts`](snippets/read-along.ts)

### 4. Safe, honest stories for children

A story model for children has three ways to go wrong: unsuitable content, someone else's characters, and made-up facts about the child's real family. The instructions handle all three. Unsuitable wishes are not refused; the story is written as if they had never been made. Protected characters are replaced with original ones. Real people and pets may appear with general warmth ("Grandpa laughed softly"), but without invented age, looks or job. Topics the parent wants to avoid win over every wish and theme.

Parents pick minutes, not words: the prompt converts them at 130 words per minute. If the provider blocks a request, the parent is asked to phrase the wish differently and gets the credits back. → [`story-prompt.ts`](snippets/story-prompt.ts)

### 5. An account without a sign-up form

Nobody wants to create an account at bedtime. Each install generates a random secret in the keychain and exchanges it for a token that is valid for a week; the server stores only a hash of the secret. Sign in with Apple is optional and links devices. If a phone already has stories when it is linked, its data is merged into the Apple account, but two Apple accounts are never merged.

## Architecture

```mermaid
flowchart LR
    App["Lori app<br/>iPhone · iPad"]
    subgraph Convex["Convex backend"]
        Data["Profiles, stories,<br/>credits, library"]
        Jobs["Story jobs<br/>text, voice, cover"]
    end
    Gemini["Google Gemini"]
    Eleven["ElevenLabs"]
    RC["RevenueCat"]

    App <-->|"live queries"| Data
    Data --> Jobs
    Jobs -->|"text, cover"| Gemini
    Jobs -->|"voice, timings"| Eleven
    Jobs -->|"result or refund"| Data
    RC -->|"purchases"| Data
```

Details on boundaries, data flow, failure modes and privacy: [ARCHITECTURE.md](ARCHITECTURE.md).

## Quality

- 26 backend tests cover charging, refunds, ownership, limits, purchases, account merging and deletion, plus prompt parsing and word timings. Four more cover the layout logic for foldable iPhones.
- Every function that touches personal data checks the owner; a foreign record looks like a missing one.
- TypeScript in strict mode with `noUncheckedIndexedAccess`, typed end to end through Convex.

## Limits and next steps

- **Safety is prompt-based.** Lori relies on its own rules and the provider's filters. A separate check of the finished text before a child hears it would be the next step.
- **No evaluation suite for the prompts.** Changes are judged by reading stories, not by a scored test set.
- **German only.** Prompts, voices and UI are German.

## In this repo

| File | Why it is worth reading |
|---|---|
| [`snippets/generation.ts`](snippets/generation.ts) | The server-side job: live draft, second model, one clear end state, cleanup by cron. |
| [`snippets/credits.ts`](snippets/credits.ts) | Charge and refund inside one transaction, with a ledger. |
| [`snippets/read-along.ts`](snippets/read-along.ts) | From character times to the highlighted word, across several audio chunks. |
| [`snippets/story-prompt.ts`](snippets/story-prompt.ts) | The rules every story follows, and a builder that never expands a parent's text. |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Boundaries, data flow, failure modes, privacy model. |

## Third-party services and libraries

Expo and React Native (MIT), expo-router and expo-audio (MIT), Zustand (MIT), jose (MIT), Convex client (Apache 2.0), RevenueCat `react-native-purchases` (MIT). Text and cover generation by Google Gemini and voices by ElevenLabs, both used through their commercial APIs.

---

The production source is private. I'm happy to walk through it or grant read-only access for interviews:
[armansamary@gmail.com](mailto:armansamary@gmail.com)

More work: [github.com/SPRTCS](https://github.com/SPRTCS)

The code excerpts in `snippets/` are MIT licensed (see [LICENSE](LICENSE)). The Lori Stories name, design, screenshots and the app itself are not.
