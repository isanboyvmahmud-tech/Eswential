import { getStore } from "@netlify/blobs";
import { createInitialState, normalizeLoadedState } from "../../../lib/core.js";

const STORE_NAME = "essential-state";
const STATE_KEY = "global-state";

function getStateStore() {
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

export async function loadBlobState() {
  const store = getStateStore();
  try {
    const raw = await store.get(STATE_KEY, { type: "json" });
    if (!raw) {
      const initial = createInitialState();
      await store.setJSON(STATE_KEY, initial);
      return initial;
    }
    return normalizeLoadedState(raw);
  } catch (err) {
    console.error("Failed to read Netlify Blobs state:", err);
    const initial = createInitialState();
    try {
      await store.setJSON(STATE_KEY, initial);
    } catch {}
    return initial;
  }
}

export async function saveBlobState(state) {
  const store = getStateStore();
  await store.setJSON(STATE_KEY, state);
}
