import fs from "node:fs";
import path from "node:path";
import webpush from "web-push";
import { getUnit } from "../data/essential1.js";

const STATE_PATH = path.resolve(process.cwd(), "data", "state.json");
const MS_PER_HOUR = 60 * 60 * 1000;

function createWordProgress(unitNumber) {
  const unit = getUnit(unitNumber);
  const progress = {};
  for (const item of unit.words) {
    progress[item.w] = {
      learned: false,
      passed: false,
      attempts: 0,
      correctCount: 0,
      lastSeenAt: null,
    };
  }
  return progress;
}

export function createCycleState(unitNumber, cycleDays = 2, now = new Date()) {
  const startedAt = now.toISOString();
  const dueAt = new Date(now.getTime() + cycleDays * 24 * MS_PER_HOUR).toISOString();
  return {
    currentUnit: unitNumber,
    startedAt,
    dueAt,
    passed: false,
    completedAt: null,
    nextCycleStartsAt: null,
    nagCount: 0,
    lastNaggedAt: null,
    snoozedUntil: null,
    wordProgress: createWordProgress(unitNumber),
  };
}

function createInitialState() {
  const vapidKeys = webpush.generateVAPIDKeys();
  const now = new Date();
  return {
    version: 1,
    vapidKeys,
    subscriptions: [],
    settings: {
      userName: "O'quvchi",
      cycleDays: 2,
      nagMode: "relentless", // "relentless" | "deadline"
      nagIntervalMinutes: 10,
      nagStartAfterHours: 0,
      windowsToastEnabled: true,
      soundEnabled: true,
      voiceAutoSpeak: true,
      tutorStrictness: "normal",
      publicTunnelEnabled: true,
      geminiApiKey: "",
    },
    cycle: createCycleState(1, 2, now),
    quizSession: {
      mode: "recite", // "learn" | "recite" | "chat"
      pendingWord: null,
      questionType: null, // "en_to_uz" | "uz_to_en" | "sentence"
      askedAt: null,
    },
    stats: {
      totalCyclesCompleted: 0,
      totalWordsMastered: 0,
      streak: 0,
      completedUnits: [],
      history: [],
    },
    chatHistory: [
      {
        id: "welcome-1",
        role: "ai",
        text: "Assalomu alaykum! Men Essential AI Ustozingizman. Har 2 kunda Essential 1 kitobidan 20 ta yangi so'zni yodlaymiz. Hozir 1-Unit (20 ta so'z) sizni kutmoqda. Barcha 20 ta so'zni menga aytib bermaguningizcha tinch qo'ymayman! 😊 Tayyor bo'lsangiz 'Boshladik' yoki 'Imtihon' deb yozing yoxud mikrofonni bosing!",
        createdAt: now.toISOString(),
      },
    ],
  };
}

export function loadState() {
  try {
    if (!fs.existsSync(STATE_PATH)) {
      const initial = createInitialState();
      saveState(initial);
      return initial;
    }
    const raw = fs.readFileSync(STATE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed.vapidKeys?.publicKey || !parsed.vapidKeys?.privateKey) {
      parsed.vapidKeys = webpush.generateVAPIDKeys();
    }
    if (!parsed.cycle?.wordProgress) {
      parsed.cycle = createCycleState(parsed.cycle?.currentUnit || 1, parsed.settings?.cycleDays || 2);
    }
    if (!parsed.quizSession) {
      parsed.quizSession = { mode: "recite", pendingWord: null, questionType: null, askedAt: null };
    }
    if (!Array.isArray(parsed.chatHistory)) {
      parsed.chatHistory = [];
    }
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

export function getCycleSummary(state) {
  const unit = getUnit(state.cycle.currentUnit);
  const words = unit.words;
  const passedCount = words.filter((w) => state.cycle.wordProgress[w.w]?.passed).length;
  const learnedCount = words.filter((w) => state.cycle.wordProgress[w.w]?.learned).length;
  const now = Date.now();
  const dueMs = new Date(state.cycle.dueAt).getTime();
  const remainingMs = dueMs - now;
  const isOverdue = !state.cycle.passed && remainingMs <= 0;
  const snoozed = Boolean(state.cycle.snoozedUntil && new Date(state.cycle.snoozedUntil).getTime() > now);

  let nagActive = false;
  if (!state.cycle.passed && !snoozed) {
    if (state.settings.nagMode === "relentless") {
      const startMs = new Date(state.cycle.startedAt).getTime() + (state.settings.nagStartAfterHours || 0) * MS_PER_HOUR;
      nagActive = now >= startMs;
    } else {
      nagActive = isOverdue || remainingMs <= 12 * MS_PER_HOUR;
    }
  }

  return {
    unit: unit.unit,
    title: unit.title,
    titleUz: unit.titleUz,
    totalWords: words.length,
    passedCount,
    learnedCount,
    remainingWords: words.length - passedCount,
    passed: state.cycle.passed,
    startedAt: state.cycle.startedAt,
    dueAt: state.cycle.dueAt,
    remainingMs,
    isOverdue,
    nagActive,
    snoozedUntil: snoozed ? state.cycle.snoozedUntil : null,
    nagCount: state.cycle.nagCount || 0,
    lastNaggedAt: state.cycle.lastNaggedAt,
    nextCycleStartsAt: state.cycle.nextCycleStartsAt,
  };
}
