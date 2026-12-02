import QRCode from "qrcode";
import { ESSENTIAL_BOOK_1, getUnit } from "../../data/essential1.js";
import { handleAiConversation } from "../../lib/ai-tutor.js";
import {
  applySettingsUpdate,
  buildPublicPayload,
  checkAutoAdvanceCycle,
  createCycleState,
  getCycleSummary,
} from "../../lib/core.js";
import {
  buildNagPayload,
  sendWebPushToSubscriptions,
} from "../../lib/webpush-sender.js";
import { loadBlobState, saveBlobState } from "./lib/blob-store.mjs";

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function buildCloudPayload(state, origin) {
  return buildPublicPayload(state, {
    isCloudHosted: true,
    mobile: {
      enabled: true,
      status: "online",
      publicUrl: origin,
      cloudflareUrl: null,
      lhrUrl: null,
      lanUrls: [],
    },
  });
}

export default async (req) => {
  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^\/api/, "") || "/";
  const origin = url.origin;

  const state = await loadBlobState();
  if (checkAutoAdvanceCycle(state)) {
    await saveBlobState(state);
  }

  if (req.method === "GET" && subPath === "/health") {
    return json({
      ok: true,
      cloud: true,
      unit: state.cycle.currentUnit,
      passed: state.cycle.passed,
    });
  }

  if (req.method === "GET" && subPath === "/state") {
    return json(buildCloudPayload(state, origin));
  }

  if (req.method === "GET" && subPath === "/units") {
    const unitNum = url.searchParams.get("unit");
    if (unitNum) return json(getUnit(unitNum));
    return json(
      ESSENTIAL_BOOK_1.map((u) => ({
        unit: u.unit,
        title: u.title,
        titleUz: u.titleUz,
        words: u.words,
      }))
    );
  }

  if (req.method === "GET" && subPath === "/mobile/info") {
    const qrPublicDataUrl = await QRCode.toDataURL(origin, {
      width: 240,
      margin: 2,
      color: { dark: "#0f172a", light: "#ffffff" },
    }).catch(() => null);

    return json({
      ok: true,
      isCloudHosted: true,
      enabled: true,
      status: "online",
      publicUrl: origin,
      cloudflareUrl: null,
      lhrUrl: null,
      lanUrls: [],
      primaryLanUrl: null,
      qrPublicDataUrl,
      qrLanDataUrl: null,
    });
  }

  if (req.method === "POST" && subPath === "/chat") {
    const body = await req.json().catch(() => ({}));
    const { message = "", action = null, targetWord = null } = body;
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
      speakUz: result.speakUz || null,
      speakText: result.speakText || null,
      createdAt: new Date().toISOString(),
    });
    state.chatHistory = state.chatHistory.slice(-80);
    await saveBlobState(state);

    return json({
      ok: true,
      reply: result.reply,
      speakUz: result.speakUz,
      speakText: result.speakText,
      celebrate: result.celebrate,
      payload: buildCloudPayload(state, origin),
    });
  }

  if (req.method === "POST" && subPath === "/words/mark") {
    const body = await req.json().catch(() => ({}));
    const { word, learned = true } = body;
    if (!word || !state.cycle.wordProgress[word]) {
      return json({ ok: false, error: "So'z joriy unitda topilmadi" }, 400);
    }
    state.cycle.wordProgress[word].learned = Boolean(learned);
    state.cycle.wordProgress[word].lastSeenAt = new Date().toISOString();
    await saveBlobState(state);
    return json({ ok: true, payload: buildCloudPayload(state, origin) });
  }

  if (req.method === "POST" && subPath === "/cycle/select") {
    const body = await req.json().catch(() => ({}));
    const unitNum = Math.max(1, Math.min(30, Number(body?.unit) || 1));
    state.cycle = createCycleState(unitNum, state.settings.cycleDays || 2);
    state.quizSession = { mode: "recite", pendingWord: null, questionType: null, askedAt: null };
    const unit = getUnit(unitNum);
    state.chatHistory.push({
      id: `ai-unit-${Date.now()}`,
      role: "ai",
      text: `📖 ${unitNum}-Unit: "${unit.title}" (${unit.titleUz}) tanlandi! Ushbu 20 ta so'zni yodlab, menga aytib bermaguningizcha bildirishnomalar kelib turadi. Boshlash uchun "Yodlat" yoki "Imtihon" tugmasini bosing!`,
      createdAt: new Date().toISOString(),
    });
    await saveBlobState(state);
    return json({ ok: true, payload: buildCloudPayload(state, origin) });
  }

  if (req.method === "POST" && subPath === "/cycle/snooze") {
    const body = await req.json().catch(() => ({}));
    const minutes = Math.max(5, Math.min(60, Number(body?.minutes) || 15));
    state.cycle.snoozedUntil = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    await saveBlobState(state);
    return json({ ok: true, snoozedUntil: state.cycle.snoozedUntil, payload: buildCloudPayload(state, origin) });
  }

  if (req.method === "POST" && subPath === "/settings") {
    const body = await req.json().catch(() => ({}));
    applySettingsUpdate(state, body);
    await saveBlobState(state);
    return json({ ok: true, payload: buildCloudPayload(state, origin) });
  }

  if (req.method === "POST" && subPath === "/push/subscribe") {
    const sub = await req.json().catch(() => null);
    if (!sub || !sub.endpoint) {
      return json({ ok: false, error: "Noto'g'ri push subscription" }, 400);
    }
    if (!state.subscriptions.some((s) => s.endpoint === sub.endpoint)) {
      state.subscriptions.push(sub);
      await saveBlobState(state);
    }
    return json({ ok: true, totalSubscriptions: state.subscriptions.length });
  }

  if (req.method === "POST" && subPath === "/push/test") {
    const summary = getCycleSummary(state);
    if (summary.passed) {
      return json({
        ok: true,
        passed: true,
        message: "Siz allaqachon 20/20 topshirgansiz! Yangi unit boshlanganda eslatmalar yana ishlaydi.",
      });
    }
    const payload = buildNagPayload(state, summary, "manual_test");
    const webPushSent = await sendWebPushToSubscriptions(state, payload);
    state.cycle.nagCount = payload.nagNumber;
    state.cycle.lastNaggedAt = payload.timestamp;
    await saveBlobState(state);
    return json({
      ok: true,
      notification: { ...payload, channels: { webPushSent } },
      payload: buildCloudPayload(state, origin),
    });
  }

  return json({ ok: false, error: "Endpoint topilmadi" }, 404);
};

export const config = {
  path: "/api/*",
};
