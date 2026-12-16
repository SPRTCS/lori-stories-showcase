/**
 * Story generation as a server-side job (Lori Stories 2.0, Convex)
 *
 * What: the app only creates a row with status "writing". The server streams the text from
 * the model, saves a live draft about once a second, falls back to a second model, and ends
 * in exactly one of two states: ready, or failed with a refund.
 *
 * Why it is interesting: a phone can lock, lose its connection or close the app at any
 * point and the story still arrives. A cron job catches whatever never finished.
 *
 * Excerpt, trimmed for reading. Helpers are imported from files that are not part of this repo.
 */

export async function failStoryInline(
  ctx: MutationCtx,
  story: Doc<"userStories">,
  message: string,
): Promise<void> {
  if (story.status !== "writing") return;
  await ctx.db.patch("userStories", story._id, {
    status: "failed",
    error: message,
    audioStatus: story.audioStatus === "pending" ? "none" : story.audioStatus,
    coverStatus: story.coverStatus === "pending" ? "none" : story.coverStatus,
    charged: { ...ZERO },
    notified: true,
    updatedAt: Date.now(),
  });
  await deleteDraft(ctx, story._id);
  await refund(ctx, story.userId, story.charged, "Rückbuchung: Erstellung fehlgeschlagen");
  if (!story.notified) {
    await ctx.scheduler.runAfter(0, internal.generation.sendPush, {
      userId: story.userId,
      title: "Das hat nicht geklappt",
      body: "Die Geschichte konnte nicht erstellt werden. Dein Guthaben wurde zurückgebucht.",
      storyId: story._id,
    });
  }
}

export const writeStory = internalAction({
  args: { storyId: v.id("userStories") },
  returns: v.null(),
  handler: async (ctx, { storyId }) => {
    const job = await ctx.runQuery(internal.generation.getWriteJob, { storyId });
    if (!job) return null;
    const p = job.params;
    const prompt = buildStoryPrompt({
      children: job.children,
      fallbackNames: job.childNames,
      genres: p.genres,
      mood: p.mood,
      lengthMin: p.lengthMin,
      voice: p.voice,
      wish: p.wish,
      storyType: p.storyType,
      learningCategory: p.learningCategory,
      learningUnit: p.learningUnit,
      speechFocus: p.speechFocus,
      continuation: job.continuation,
    });

    const primary = process.env.GEMINI_MODEL ?? "gemini-2.5-pro";
    const models = [...new Set([primary, "gemini-2.5-flash"])];
    let userMessage = MSG_TEXT_FAILED;

    for (let attempt = 0; attempt < models.length; attempt++) {
      const model = models[attempt]!;
      let lastPatch = Date.now();
      try {
        if (attempt > 0) await ctx.runMutation(internal.generation.patchProgress, { storyId, title: "", text: "" });
        const result = await streamGemini({
          model,
          system: SYSTEM_INSTRUCTION,
          prompt,
          temperature: 1.0,
          onText: async (acc) => {
            if (Date.now() - lastPatch < PATCH_INTERVAL_MS) return;
            lastPatch = Date.now();
            const partial = parseStory(acc);
            await ctx.runMutation(internal.generation.patchProgress, { storyId, ...partial });
          },
        });
        const parsed = parseStory(result.text);
        if (parsed.text.length >= MIN_STORY_CHARS) {
          const title = parsed.title || (job.childNames ? `Eine Geschichte für ${job.childNames}` : "Eine neue Geschichte");
          await ctx.runMutation(internal.generation.finishText, { storyId, title, text: parsed.text });
          return null;
        }
        const blocked =
          !!result.blockReason || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"].includes(result.finishReason ?? "");
        if (blocked) userMessage = MSG_BLOCKED;
        console.warn(
          `Gemini ${model} returned too little text (${parsed.text.length} chars, finish ${result.finishReason}, block ${result.blockReason})`,
        );
      } catch (e) {
        console.error(`Gemini ${model} failed`, e);
        if (e instanceof UserFacingError) {
          userMessage = `${e.userMessage} Dein Guthaben wurde zurückgebucht.`;
          break;
        }
      }
    }
    await ctx.runMutation(internal.generation.failStory, { storyId, error: userMessage });
    return null;
  },
});

// Runs every 10 minutes from a cron job.
export const sweepStuck = internalMutation({
  args: {},
  returns: v.object({ texts: v.number(), audios: v.number() }),
  handler: async (ctx) => {
    const cutoff = Date.now() - STUCK_AFTER_MS;
    const writing = await ctx.db
      .query("userStories")
      .withIndex("by_status", (q) => q.eq("status", "writing").lt("_creationTime", cutoff))
      .take(50);
    for (const s of writing) await failStoryInline(ctx, s, MSG_TIMEOUT);

    const pendingAudio = await ctx.db
      .query("userStories")
      .withIndex("by_source_and_audioStatus", (q) =>
        q.eq("source", "generated").eq("audioStatus", "pending").lt("_creationTime", cutoff),
      )
      .take(100);
    let audios = 0;
    for (const s of pendingAudio) {
      if (s.status === "ready" && s.updatedAt < cutoff) {
        await failAudioInline(ctx, s, "timeout");
        audios++;
      }
    }
    return { texts: writing.length, audios };
  },
});
