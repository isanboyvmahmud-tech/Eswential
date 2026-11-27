import fs from "node:fs";
import path from "node:path";
import {
  createCycleState,
  createInitialState,
  getCycleSummary,
  normalizeLoadedState,
} from "./core.js";

const STATE_PATH = path.resolve(process.cwd(), "data", "state.json");

export { createCycleState, getCycleSummary };

export function loadState() {
  try {
    if (!fs.existsSync(STATE_PATH)) {
      const initial = createInitialState();
      saveState(initial);
      return initial;
    }
    const raw = fs.readFileSync(STATE_PATH, "utf8");
    const parsed = normalizeLoadedState(JSON.parse(raw));
    return parsed;
  } catch (err) {
    console.error("Failed to load state, recreating:", err);
    const initial = createInitialState();
    saveState(initial);
    return initial;
  }
}

export function saveState(state) {
  const dir = path.dirname(STATE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${STATE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmpPath, STATE_PATH);
}
