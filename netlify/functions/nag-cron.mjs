import {
  checkAutoAdvanceCycle,
  getCycleSummary,
} from "../../lib/core.js";
import {
  buildNagPayload,
  sendWebPushToSubscriptions,
} from "../../lib/webpush-sender.js";
import { loadBlobState, saveBlobState } from "./lib/blob-store.mjs";

export default async () => {
  const state = await loadBlobState();

  // 1. Auto-advance when 2-day cycle rest period finishes
  if (checkAutoAdvanceCycle(state)) {
    await saveBlobState(state);
    return;
  }

  // 2. Relentless Web Push notifications while 20/20 words are not yet passed
  const summary = getCycleSummary(state);
  if (!summary.nagActive) return;

  const now = Date.now();
  const baseIntervalMs = (state.settings.nagIntervalMinutes || 10) * 60 * 1000;
  const effectiveIntervalMs = summary.isOverdue
    ? Math.max(5 * 60 * 1000, Math.floor(baseIntervalMs / 2))
    : baseIntervalMs;

  const lastAnchor = state.cycle.lastNaggedAt
    ? new Date(state.cycle.lastNaggedAt).getTime()
    : new Date(state.cycle.startedAt).getTime();

  if (now - lastAnchor >= effectiveIntervalMs) {
    const payload = buildNagPayload(state, summary, "scheduled");
    await sendWebPushToSubscriptions(state, payload);
    state.cycle.nagCount = payload.nagNumber;
    state.cycle.lastNaggedAt = payload.timestamp;
    await saveBlobState(state);
  }
};

export const config = {
  schedule: "*/5 * * * *",
};
