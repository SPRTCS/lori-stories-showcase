# Lori Stories architecture

This describes version 2.0, the generation that is live today. Lori has two parts: an Expo app and a Convex backend that holds the data and runs every AI job. The app never talks to an AI provider.

## Boundaries

| Part | Responsibility | Holds |
|---|---|---|
| **App** (Expo, React Native) | Child profiles, story questionnaire, player, read-along, shop | A device secret and session token in the keychain, audio files after the first listen |
| **Convex** | Sign-in, ownership checks, credits, story jobs, library, push messages | Profiles, stories, audio and covers, credit ledger, purchase records |
| **Google Gemini** | Story text and cover pictures | Called only by the backend |
| **ElevenLabs** | One of three voices, with character timings | Called only by the backend |
| **RevenueCat** | Subscriptions and credit packs | Purchase records, read by the backend |

## Data flow: one personal story

1. **Questionnaire.** The parent picks up to four saved children, up to three themes, a style, a length (3, 5, 8 or 12 minutes), a voice and an optional wish.
2. **Create.** One mutation validates every field, checks that the children belong to the caller, applies the limits (30 stories a day, three at a time), takes the credits, and inserts the story with the status `writing`.
3. **Text.** A scheduled action builds the prompt and streams the answer. A draft is saved at most every 1.2 seconds in its own table, so the frequent updates do not re-run the query behind the story list.
4. **Voice and cover.** Once the text is final, two independent actions start. The voice action stores one audio file and the word timings. The cover action stores a picture.
5. **Notify.** A push message goes out when the text is done and the voice is no longer pending.

The app watches the same record through a live query, so the screen follows the job without polling.

## States

Text: `writing` → `ready` or `failed`. Voice and cover: `none`, `pending`, `ready` or `failed`, independent of each other. Every step checks the current state before it writes. A late result for a deleted or timed-out story is dropped and its file removed.

## Failure modes

| Situation | What happens |
|---|---|
| First model fails or returns fewer than 200 characters | The draft is cleared and a second model writes the story. |
| Both models fail | The story is marked as failed and everything charged is returned. |
| The provider blocks the request | The parent is asked to phrase the wish differently; credits are returned. |
| Voice fails | The text stays readable, the audio minutes are returned, and the parent can try again. |
| Cover fails | The story works without a cover. It costs nothing. |
| A job never finishes | A cron job ends it after 15 minutes and returns the credits. |
| The phone is offline | The session is retried with growing delays; audio already heard plays from the device. |

## Credits and purchases

Credits live in two buckets: the monthly quota, used first, and permanent credits from purchases and refunds, which never expire. Every change writes a ledger line the parent can see. The backend asks RevenueCat for the caller's purchases and records each transaction under its own key, so running the sync again changes nothing.

## Privacy and security model

- **Sign-in.** A random device secret is exchanged for an RS256 token with a lifetime of seven days. The server stores only the SHA-256 hash of the secret. Sign in with Apple tokens are verified against Apple's public keys.
- **Ownership.** Every read and write of personal data goes through the signed-in user. A record of someone else is reported as not found.
- **Provider keys** exist only in the backend environment.
- **What reaches the AI providers.** Gemini receives the child's profile fields the parent filled in, the wish and the story settings. ElevenLabs receives the finished story text.
- **Deletion.** Deleting the account removes devices and user immediately, which invalidates access, and then stories, files, profiles and ledger in batches.
- **Covers** show children small and stylised, never as a realistic portrait.

## Key decisions

- **Jobs on the server.** The phone is the least reliable place for a task that takes minutes. The cost is a backend that stores personal data and has to protect it.
- **Text, voice and cover as separate steps.** A failed voice or cover never costs the parent the story.
- **Own tokens instead of a sign-up.** Stories work from the first launch, and an account stays optional.
- **Timings stored apart from the story.** They are large and only needed while reading along.

## Build and release

The app is built with Expo Application Services and released through App Store Connect. The backend deploys with the Convex CLI; its generated types keep app and backend in step.
