import webpush from "web-push";
import { ESSENTIAL_BOOK_1, getTotalWords, getUnit } from "../data/essential1.js";

const MS_PER_HOUR = 60 * 60 * 1000;

export function createWordProgress(unitNumber) {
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

export function createInitialState() {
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
      mode: "recite",
      pendingWord: "afraid",
      questionType: "uz_to_en",
      askedAt: now.toISOString(),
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
        text: "Assalomu alaykum! Men sizga o'zbekchasini aytaman, siz menga inglizchasini ayting. Barcha 20 ta so'zni topshirmaguningizcha tinch qo'ymayman! 😊\n\n🎯 [20 ta so'z qoldi]\nO'zbekchasi: **\"qo'rqqan\"**\nInglizchasini ayting!",
        speakUz: "Assalomu alaykum! Men o'zbekchasini aytaman, siz inglizchasini ayting. Birinchi so'z: qo'rqqan — inglizchasi nima?",
        createdAt: now.toISOString(),
      },
    ],
  };
}

export function normalizeLoadedState(parsed) {
  if (!parsed || typeof parsed !== "object") {
    return createInitialState();
  }
  if (!parsed.vapidKeys?.publicKey || !parsed.vapidKeys?.privateKey) {
    parsed.vapidKeys = webpush.generateVAPIDKeys();
  }
  if (!parsed.cycle?.wordProgress) {
    parsed.cycle = createCycleState(parsed.cycle?.currentUnit || 1, parsed.settings?.cycleDays || 2);
  }
  if (!parsed.quizSession) {
    parsed.quizSession = { mode: "recite", pendingWord: null, questionType: null, askedAt: null };
  }
  if (!parsed.settings) {
    parsed.settings = createInitialState().settings;
  }
  if (!parsed.stats) {
    parsed.stats = createInitialState().stats;
  }
  if (!Array.isArray(parsed.subscriptions)) {
    parsed.subscriptions = [];
  }
  if (!Array.isArray(parsed.chatHistory)) {
    parsed.chatHistory = [];
  }
  // Ensure active question is always Uzbek -> English
  if (
    !parsed.cycle.passed &&
    (!parsed.quizSession.pendingWord ||
      parsed.quizSession.questionType === "en_to_uz" ||
      parsed.quizSession.questionType === "sentence")
  ) {
    const unit = getUnit(parsed.cycle.currentUnit);
    const pendingObj =
      unit.words.find((w) => w.w === parsed.quizSession.pendingWord && !parsed.cycle.wordProgress[w.w]?.passed) ||
      unit.words.find((w) => !parsed.cycle.wordProgress[w.w]?.passed);
    if (pendingObj) {
      parsed.quizSession.pendingWord = pendingObj.w;
      parsed.quizSession.questionType = "uz_to_en";
      parsed.quizSession.askedAt = new Date().toISOString();
      const last = parsed.chatHistory[parsed.chatHistory.length - 1];
      if (!last || !last.speakUz) {
        const remaining = unit.words.filter((w) => !parsed.cycle.wordProgress[w.w]?.passed).length;
        parsed.chatHistory.push({
          id: `ai-uz-${Date.now()}`,
          role: "ai",
          text: `🔄 Yangi rejim: Men sizga o'zbekchasini aytaman, siz menga inglizchasini ayting!\n\n🎯 [${remaining} ta so'z qoldi]\nO'zbekchasi: **"${pendingObj.uz}"**\nInglizchasini ayting!`,
          speakUz: `${pendingObj.uz} — inglizchasi nima?`,
          createdAt: new Date().toISOString(),
        });
      }
    }
  }
  return parsed;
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

export function checkAutoAdvanceCycle(state) {
  const now = Date.now();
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
      state.chatHistory = state.chatHistory.slice(-80);
      return true;
    }
  }
  return false;
}

export function applySettingsUpdate(state, body = {}) {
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
  if (typeof body.publicTunnelEnabled === "boolean") s.publicTunnelEnabled = body.publicTunnelEnabled;
  if (typeof body.geminiApiKey === "string" && !body.geminiApiKey.includes("••••")) {
    s.geminiApiKey = body.geminiApiKey.trim();
  }
}

export function buildPublicPayload(currentState, extras = {}) {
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
    isCloudHosted: Boolean(extras.isCloudHosted),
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
    mobile: extras.mobile || null,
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
