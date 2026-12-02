import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ESSENTIAL_BOOK_1, getTotalWords, getUnit } from "../data/essential1.js";
import { evaluateWordAnswer, handleAiConversation } from "../lib/ai-tutor.js";
import { getLanUrls, getMobileAccessInfo } from "../lib/mobile.js";
import { createCycleState, getCycleSummary } from "../lib/storage.js";

// 1. Verify full 30 units x 20 words = 600 words dataset integrity
assert.equal(ESSENTIAL_BOOK_1.length, 30, "Must have 30 units");
assert.equal(getTotalWords(), 600, "Must have exactly 600 words across Book 1");

for (let u = 1; u <= 30; u++) {
  const unit = getUnit(u);
  assert.equal(unit.unit, u, `Unit number mismatch at ${u}`);
  assert.equal(unit.words.length, 20, `Unit ${u} must have 20 words`);
  const seen = new Set();
  for (const w of unit.words) {
    assert.ok(w.w && w.pos && w.ph && w.uz && w.en && w.ex && w.exUz, `Missing fields in Unit ${u} word ${w.w}`);
    assert.ok(!seen.has(w.w), `Duplicate word ${w.w} in Unit ${u}`);
    seen.add(w.w);
  }
}

// 2. Verify AI grading, refusal to stop nagging until 20/20, and completion silence
const mockState = {
  settings: {
    cycleDays: 2,
    nagMode: "relentless",
    nagIntervalMinutes: 10,
    nagStartAfterHours: 0,
    tutorStrictness: "normal",
    geminiApiKey: "",
  },
  cycle: createCycleState(1, 2),
  quizSession: { mode: "recite", pendingWord: null, questionType: null, askedAt: null },
  stats: { totalCyclesCompleted: 0, totalWordsMastered: 0, streak: 0, completedUnits: [], history: [] },
  chatHistory: [],
};

// Before completing 20 words, nagActive must be true
assert.equal(getCycleSummary(mockState).nagActive, true, "Relentless nag must start active");

// Asking AI to stop before reciting must NOT stop notifications
const stopResp = await handleAiConversation(mockState, "Tinch qo'y!");
assert.equal(mockState.cycle.passed, false);
assert.match(stopResp.reply, /tinch qo'ymayman/i);

// Complete all 20 words in Unit 1 (AI speaks Uzbek -> User speaks/answers English)
for (let i = 0; i < 20; i++) {
  const currentWord = mockState.quizSession.pendingWord;
  assert.ok(currentWord, `Expected pendingWord at step ${i}`);
  assert.equal(mockState.quizSession.questionType === "uz_to_en" || mockState.quizSession.questionType === "sentence_uz", true, "AI must ask in Uzbek so user answers in English");
  const wordObj = getUnit(1).words.find((w) => w.w === currentWord);
  const answer = wordObj.w;
  assert.equal(evaluateWordAnswer(wordObj, answer, mockState.quizSession.questionType), true);
  const stepRes = await handleAiConversation(mockState, answer);
  assert.ok(stepRes.speakUz && stepRes.speakUz.length > 0, "AI reply must include Uzbek speech text");
  if (i === 19) {
    assert.equal(stepRes.celebrate, true);
  }
}

const afterSummary = getCycleSummary(mockState);
assert.equal(afterSummary.passedCount, 20, "All 20 words must be passed");
assert.equal(afterSummary.passed, true, "Cycle must be marked passed");
assert.equal(afterSummary.nagActive, false, "Notifications must stop once 20/20 passed");

// 2b. Verify chat-based unit selection ("5-unit") & /clean chat clearing
mockState.chatHistory = [{ id: "1", role: "user", text: "old" }, { id: "2", role: "ai", text: "old reply" }];
const cleanRes = await handleAiConversation(mockState, "/clean");
assert.equal(cleanRes.clearChat, true, "/clean must trigger chat clear");
assert.equal(mockState.chatHistory.length, 0, "/clean must clear chatHistory array");
assert.equal(mockState.cycle.passed, true, "/clean must preserve unit progress");

const unitSwitchRes = await handleAiConversation(mockState, "5-unit");
assert.equal(mockState.cycle.currentUnit, 5, "Chat command '5-unit' must switch to Unit 5");
assert.match(unitSwitchRes.reply, /5-Unit/i);
assert.ok(mockState.quizSession.pendingWord, "Switching unit must immediately ask a question from Unit 5");

// 2c. Verify Uzbek AI + English User Free Chat mode
mockState.cycle = createCycleState(1, 2);
const chatStart = await handleAiConversation(mockState, "", { action: "chat" });
assert.equal(mockState.quizSession.mode, "chat");
assert.ok(chatStart.speakUz?.length > 10, "Free chat starter must speak Uzbek");
const chatReply = await handleAiConversation(mockState, "I am afraid of lions");
assert.match(chatReply.reply, /afraid/i, "Free chat must recognize user's English target word");
assert.ok(chatReply.speakUz?.length > 10, "Free chat reply must speak Uzbek back to user");

// 3. Verify Windows startup scripts, Netlify config, & mobile QR access helper
for (const file of [
  "netlify.toml",
  "netlify/functions/api.mjs",
  "netlify/functions/nag-cron.mjs",
  "netlify/functions/lib/blob-store.mjs",
  "scripts/start-essential.bat",
  "scripts/start-background.vbs",
  "scripts/enable-autostart.bat",
  "scripts/disable-autostart.bat",
  "scripts/allow-firewall.bat",
  "public/sw.js",
  "public/manifest.json",
]) {
  assert.ok(fs.existsSync(path.resolve(process.cwd(), file)), `Missing ${file}`);
}

const apiMod = await import("../netlify/functions/api.mjs");
assert.equal(typeof apiMod.default, "function", "Netlify api function must export default handler");
assert.equal(apiMod.config?.path, "/api/*", "Netlify api function must route /api/*");

const cronMod = await import("../netlify/functions/nag-cron.mjs");
assert.equal(typeof cronMod.default, "function", "Netlify cron function must export default handler");
assert.ok(cronMod.config?.schedule, "Netlify cron function must define schedule");

const lans = getLanUrls(3737);
assert.ok(Array.isArray(lans), "getLanUrls must return an array");
const mobileInfo = await getMobileAccessInfo(3737);
if (mobileInfo.primaryLanUrl) {
  assert.ok(mobileInfo.qrLanDataUrl?.startsWith("data:image/png;base64,"), "QR code PNG must be generated for LAN URL");
}

console.log("ALL_VERIFICATIONS_PASSED: 30 units, 600 words, AI recitation, mobile QR & relentless nag logic verified.");
