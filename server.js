import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESSENTIAL_BOOK_1, getTotalWords, getUnit } from "./data/essential1.js";
import { handleAiConversation } from "./lib/ai-tutor.js";
import {
  addSseClient,
  broadcastSse,
  dispatchNagNotification,
  setupWebPush,
} from "./lib/notifier.js";
import {
  getLanUrls,
  getMobileAccessInfo,
  getTunnelStatus,
  startTunnel,
  stopTunnel,
} from "./lib/mobile.js";
import { createCycleState, getCycleSummary, loadState, saveState } from "./lib/storage.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3737);
const HOST = process.env.HOST || "0.0.0.0";

let state = loadState();
setupWebPush(state.vapidKeys);

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function buildPublicPayload(currentState) {
  const unit = getUnit(currentState.cycle.currentUnit);
  const summary = getCycleSummary(currentState);
  const words = unit.words.map((w) => ({
    ...w,
    progress: currentState.cycle.wordProgress[w.w] || {
      learned: false,
      passed: false,
      attempts: 0,
      correctCount: 0,
      lastSeenAt: null,
    },
  }));

  return {
    serverTime: new Date().toISOString(),
    totalBookWords: getTotalWords(),
    vapidPublicKey: currentState.vapidKeys.publicKey,
    summary,
    unit: {
      unit: unit.unit,
      title: unit.title,
      titleUz: unit.titleUz,
      words,
    },
    quizSession: currentState.quizSession,
    settings: {
      ...currentState.settings,
      geminiApiKey: currentState.settings.geminiApiKey ? "••••••••" : "",
      hasGeminiKey: Boolean(currentState.settings.geminiApiKey),
    },
    stats: currentState.stats,
    mobile: {
      ...getTunnelStatus(),
      lanUrls: getLanUrls(PORT),
    },
    chatHistory: currentState.chatHistory.slice(-60),
    unitsOverview: ESSENTIAL_BOOK_1.map((u) => ({
      unit: u.unit,
      title: u.title,
      titleUz: u.titleUz,
      wordCount: u.words.length,
      completed: currentState.stats.completedUnits.includes(u.unit),
      active: u.unit === currentState.cycle.currentUnit,
    })),
  };
}

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    uptimeSeconds: Math.round(process.uptime()),
    unit: state.cycle.currentUnit,
    passed: state.cycle.passed,
  });
});

app.get("/api/state", (_req, res) => {
  res.json(buildPublicPayload(state));
});

app.get("/api/units", (req, res) => {
  if (req.query.unit) {
    const unit = getUnit(req.query.unit);
    return res.json(unit);
  }
  return res.json(
    ESSENTIAL_BOOK_1.map((u) => ({
      unit: u.unit,
      title: u.title,
      titleUz: u.titleUz,
      words: u.words,
    }))
  );
});

app.get("/api/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify(getCycleSummary(state))}\n\n`);
  addSseClient(res);
});

app.post("/api/chat", async (req, res) => {
  try {
    const { message = "", action = null, targetWord = null } = req.body || {};
    const nowIso = new Date().toISOString();

    if (String(message).trim()) {
      state.chatHistory.push({
        id: `u-${Date.now()}`,
        role: "user",
        text: String(message).trim(),
        createdAt: nowIso,
      });
    }

    const result = await handleAiConversation(state, message, { action, targetWord });

    state.chatHistory.push({
      id: `ai-${Date.now() + 1}`,
      role: "ai",
      text: result.reply,
      speakText: result.speakText || null,
      createdAt: new Date().toISOString(),
    });
    state.chatHistory = state.chatHistory.slice(-80);

    saveState(state);
    broadcastSse("state", buildPublicPayload(state));

    res.json({
      ok: true,
      reply: result.reply,
      speakText: result.speakText,
      celebrate: result.celebrate,
      payload: buildPublicPayload(state),
    });
  } catch (err) {
    console.error("Chat error:", err);
    res.status(500).json({ ok: false, error: "AI javob berishda xatolik yuz berdi" });
  }
});

app.post("/api/words/mark", (req, res) => {
  const { word, learned = true } = req.body || {};
  if (!word || !state.cycle.wordProgress[word]) {
    return res.status(400).json({ ok: false, error: "So'z joriy unitda topilmadi" });
  }
  state.cycle.wordProgress[word].learned = Boolean(learned);
  state.cycle.wordProgress[word].lastSeenAt = new Date().toISOString();
  saveState(state);
  broadcastSse("state", buildPublicPayload(state));
  return res.json({ ok: true, payload: buildPublicPayload(state) });
});

app.post("/api/cycle/select", (req, res) => {
  const unitNum = Math.max(1, Math.min(30, Number(req.body?.unit) || 1));
  state.cycle = createCycleState(unitNum, state.settings.cycleDays || 2);
  state.quizSession = { mode: "recite", pendingWord: null, questionType: null, askedAt: null };
  const unit = getUnit(unitNum);
  state.chatHistory.push({
    id: `ai-unit-${Date.now()}`,
    role: "ai",
    text: `📖 ${unitNum}-Unit: "${unit.title}" (${unit.titleUz}) tanlandi! Ushbu 20 ta so'zni yodlab, menga aytib bermaguningizcha bildirishnomalar kelib turadi. Boshlash uchun "Yodlat" yoki "Imtihon" tugmasini bosing!`,
    createdAt: new Date().toISOString(),
  });
  saveState(state);
  broadcastSse("state", buildPublicPayload(state));
  res.json({ ok: true, payload: buildPublicPayload(state) });
});

app.post("/api/cycle/snooze", (req, res) => {
  const minutes = Math.max(5, Math.min(60, Number(req.body?.minutes) || 15));
  state.cycle.snoozedUntil = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  saveState(state);
  broadcastSse("state", buildPublicPayload(state));
  res.json({ ok: true, snoozedUntil: state.cycle.snoozedUntil, payload: buildPublicPayload(state) });
});

app.post("/api/settings", (req, res) => {
  const body = req.body || {};
  const s = state.settings;
  if (typeof body.userName === "string" && body.userName.trim()) s.userName = body.userName.trim().slice(0, 40);
  if (body.cycleDays !== undefined) s.cycleDays = Math.max(1, Math.min(7, Number(body.cycleDays) || 2));
  if (body.nagIntervalMinutes !== undefined) {
    s.nagIntervalMinutes = Math.max(1, Math.min(180, Number(body.nagIntervalMinutes) || 10));
  }
  if (body.nagStartAfterHours !== undefined) {
    s.nagStartAfterHours = Math.max(0, Math.min(48, Number(body.nagStartAfterHours) || 0));
  }
  if (body.nagMode === "relentless" || body.nagMode === "deadline") s.nagMode = body.nagMode;
  if (typeof body.windowsToastEnabled === "boolean") s.windowsToastEnabled = body.windowsToastEnabled;
  if (typeof body.soundEnabled === "boolean") s.soundEnabled = body.soundEnabled;
  if (typeof body.voiceAutoSpeak === "boolean") s.voiceAutoSpeak = body.voiceAutoSpeak;
  if (body.tutorStrictness === "strict" || body.tutorStrictness === "normal") {
    s.tutorStrictness = body.tutorStrictness;
  }
  if (typeof body.geminiApiKey === "string" && !body.geminiApiKey.includes("••••")) {
    s.geminiApiKey = body.geminiApiKey.trim();
  }

  saveState(state);
  broadcastSse("state", buildPublicPayload(state));
  res.json({ ok: true, payload: buildPublicPayload(state) });
});

app.post("/api/push/subscribe", (req, res) => {
  const sub = req.body;
  if (!sub || !sub.endpoint) {
    return res.status(400).json({ ok: false, error: "Noto'g'ri push subscription" });
  }
  const exists = state.subscriptions.some((s) => s.endpoint === sub.endpoint);
  if (!exists) {
    state.subscriptions.push(sub);
    saveState(state);
  }
  return res.json({ ok: true, totalSubscriptions: state.subscriptions.length });
});

app.post("/api/push/test", async (_req, res) => {
  const summary = getCycleSummary(state);
  if (summary.passed) {
    return res.json({
      ok: true,
      passed: true,
      message: "Siz allaqachon 20/20 topshirgansiz! Yangi unit boshlanganda eslatmalar yana ishlaydi.",
    });
  }
  const result = await dispatchNagNotification(state, summary, saveState, "manual_test");
  broadcastSse("state", buildPublicPayload(state));
  return res.json({ ok: true, notification: result, payload: buildPublicPayload(state) });
});

app.get("/api/mobile/info", async (_req, res) => {
  const info = await getMobileAccessInfo(PORT);
  res.json({ ok: true, ...info });
});

app.post("/api/mobile/tunnel", async (req, res) => {
  const enabled = req.body?.enabled !== false;
  const restart = Boolean(req.body?.restart);
  state.settings.publicTunnelEnabled = enabled;
  saveState(state);

  if (!enabled) {
    stopTunnel();
  } else if (restart) {
    stopTunnel();
    startTunnel(PORT, () => broadcastSse("state", buildPublicPayload(state)));
  } else {
    startTunnel(PORT, () => broadcastSse("state", buildPublicPayload(state)));
  }

  const info = await getMobileAccessInfo(PORT);
  broadcastSse("state", buildPublicPayload(state));
  res.json({ ok: true, ...info, payload: buildPublicPayload(state) });
});

// Background 2-Day Cycle & Relentless Notification Scheduler
async function runSchedulerTick() {
  try {
    const now = Date.now();
    // 1. Auto-advance to next unit when 2-day rest window ends
    if (state.cycle.passed && state.cycle.nextCycleStartsAt) {
      if (now >= new Date(state.cycle.nextCycleStartsAt).getTime()) {
        const nextNum = state.cycle.currentUnit >= 30 ? 1 : state.cycle.currentUnit + 1;
        state.cycle = createCycleState(nextNum, state.settings.cycleDays || 2);
        state.quizSession = { mode: "recite", pendingWord: null, questionType: null, askedAt: null };
        const nextUnit = getUnit(nextNum);
        state.chatHistory.push({
          id: `ai-auto-${now}`,
          role: "ai",
          text: `⏰ Yangi 2 kunlik sikl boshlandi! ${nextNum}-Unit ("${nextUnit.title}") — 20 ta yangi so'z tayyor. Aytib bermaguningizcha bildirishnomalar kelib turadi!`,
          createdAt: new Date().toISOString(),
        });
        saveState(state);
        broadcastSse("state", buildPublicPayload(state));
      }
      return;
    }

    // 2. Relentless notifications until all 20 words are recited/passed
    const summary = getCycleSummary(state);
    if (!summary.nagActive) return;

    const baseIntervalMs = (state.settings.nagIntervalMinutes || 10) * 60 * 1000;
    const effectiveIntervalMs = summary.isOverdue
      ? Math.max(60 * 1000, Math.floor(baseIntervalMs / 2))
      : baseIntervalMs;

    const lastAnchor = state.cycle.lastNaggedAt
      ? new Date(state.cycle.lastNaggedAt).getTime()
      : new Date(state.cycle.startedAt).getTime();

    if (now - lastAnchor >= effectiveIntervalMs) {
      await dispatchNagNotification(state, summary, saveState, "scheduled");
      broadcastSse("state", buildPublicPayload(state));
    }
  } catch (err) {
    console.error("Scheduler tick error:", err);
  }
}

const schedulerTimer = setInterval(runSchedulerTick, 15 * 1000);
schedulerTimer.unref?.();

const server = app.listen(PORT, HOST, () => {
  console.log(`Essential AI Mentor ishga tushdi: http://localhost:${PORT}`);
  const lans = getLanUrls(PORT);
  if (lans.length > 0) {
    console.log(`Wi-Fi orqali telefondan kirish: ${lans.map((l) => l.url).join(", ")}`);
  }
  if (state.settings.publicTunnelEnabled !== false) {
    startTunnel(PORT, () => broadcastSse("state", buildPublicPayload(state)));
  }
});

export { app, server };
