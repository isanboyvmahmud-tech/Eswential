import { getUnit } from "../data/essential1.js";
import { createCycleState, getCycleSummary } from "./storage.js";

export function normalizeText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[‘’`ʻʼ´]/g, "'")
    .replace(/o'/g, "o'")
    .replace(/g'/g, "g'")
    .replace(/[^a-z0-9'\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripApostrophes(str) {
  return str.replace(/'/g, "");
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function fuzzyMatch(input, target, strictness = "normal") {
  const normIn = normalizeText(input);
  const normTarget = normalizeText(target);
  if (!normIn || !normTarget) return false;
  if (normIn === normTarget) return true;

  const bareIn = stripApostrophes(normIn);
  const bareTarget = stripApostrophes(normTarget);
  if (bareIn === bareTarget) return true;

  // Check if user answered inside a phrase (e.g., "bu qo'rqqan degani")
  if (bareIn.includes(bareTarget) && bareTarget.length >= 3) return true;

  const maxDist = strictness === "strict" ? 1 : bareTarget.length >= 6 ? 2 : 1;
  if (levenshtein(bareIn, bareTarget) <= maxDist) return true;

  // Check individual words inside user input
  const tokens = bareIn.split(" ").filter((t) => t.length >= 3);
  return tokens.some((tok) => levenshtein(tok, bareTarget) <= 1);
}

export function evaluateWordAnswer(wordObj, userInput, questionType, strictness = "normal") {
  if (questionType === "uz_to_en" || questionType === "sentence") {
    return fuzzyMatch(userInput, wordObj.w, strictness);
  }
  // en_to_uz: accept primary Uzbek meaning + synonyms + English word only if NOT en_to_uz
  const uzCandidates = [wordObj.uz, ...(wordObj.alts || [])];
  return uzCandidates.some((cand) => fuzzyMatch(userInput, cand, strictness));
}

function getUnpassedWords(state) {
  const unit = getUnit(state.cycle.currentUnit);
  return unit.words.filter((w) => !state.cycle.wordProgress[w.w]?.passed);
}

function pickNextQuestion(state, excludeWord = null) {
  const unpassed = getUnpassedWords(state);
  if (unpassed.length === 0) return null;
  const pool = unpassed.length > 1 && excludeWord
    ? unpassed.filter((w) => w.w !== excludeWord)
    : unpassed;
  // Prioritize words with fewer attempts so every word is practiced evenly
  pool.sort((a, b) => {
    const pa = state.cycle.wordProgress[a.w]?.attempts || 0;
    const pb = state.cycle.wordProgress[b.w]?.attempts || 0;
    return pa - pb;
  });
  const chosen = pool[0];
  const types = ["en_to_uz", "uz_to_en", "sentence"];
  const attempts = state.cycle.wordProgress[chosen.w]?.attempts || 0;
  const qType = types[attempts % types.length];
  return { wordObj: chosen, questionType: qType };
}

function formatQuestionPrompt(wordObj, questionType, remaining) {
  if (questionType === "en_to_uz") {
    return `🎯 [${remaining} ta so'z qoldi]\n"${wordObj.w}" (${wordObj.pos}.) ${wordObj.ph} — o'zbekchaga tarjimasi nima? (Yozing yoki ovozda ayting!)`;
  }
  if (questionType === "uz_to_en") {
    return `🎯 [${remaining} ta so'z qoldi]\nO'zbekcha "${wordObj.uz}" so'zining inglizchasi nima? (Ingliz tilida ayting yoki yozing!)`;
  }
  const blanked = wordObj.ex.replace(new RegExp(`\\b${wordObj.w}\\w*\\b`, "i"), "_____");
  return `🎯 [${remaining} ta so'z qoldi]\nBo'sh joyga qaysi so'z tushadi?\n"${blanked}"\n(Ma'nosi: ${wordObj.uz})`;
}

async function callOptionalGemini(apiKey, systemPrompt, userMessage) {
  if (!apiKey) return null;
  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: `${systemPrompt}\n\nFoydalanuvchi xabari: ${userMessage}` }],
          },
        ],
        generationConfig: { temperature: 0.7, maxOutputTokens: 300 },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  } catch {
    return null;
  }
}

export async function handleAiConversation(state, rawMessage, options = {}) {
  const unit = getUnit(state.cycle.currentUnit);
  const msg = String(rawMessage || "").trim();
  const norm = normalizeText(msg);
  const action = options.action || null; // optional explicit button intent
  const targetWord = options.targetWord || null;

  const replyParts = [];
  let speakText = null;
  let celebrate = false;

  // Clear chat history via /clean (or /clear) command without erasing study progress
  if (action === "clean" || /^\/(clean|clear)\b/i.test(msg)) {
    state.chatHistory = [];
    const summary = getCycleSummary(state);
    return {
      clearChat: true,
      reply: `🧹 Chat tozalandi! Joriy ${summary.unit}-Unit (${summary.passedCount}/20 topshirildi). Davom etish uchun "Imtihon" yoki "5 ta o'rgat" tugmasini bosing.`,
      speakText: null,
      celebrate: false,
      summary,
    };
  }

  // Handle explicit start / mode switches or natural Uzbek intents
  const wantsStop = /\b(tinch qoy|toxtat|to'xtat|uxla|bas qil|stop|jim)\b/i.test(norm);
  const wantsHelpHint = /^(yordam|hint|bilmayman|ayt|osonlashtir|\?)$/i.test(norm) || action === "hint";
  const wantsLearn = action === "learn" || /\b(orgat|o'rgat|yodlat|boshla|dars|sozlar|so'zlar)\b/i.test(norm);
  const wantsRecite = action === "recite" || /\b(imtihon|topshir|aytib ber|tekshir|savol ber|sinov)\b/i.test(norm);
  const wantsFreeChat = action === "chat" || /\b(suhbat|gaplash|dialog)\b/i.test(norm);

  // Allow switching to a specific unit directly in chat ("5-unit", "unit 12", "7 unitga o't")
  const unitPickMatch = norm.match(/\b(?:unit\s*(\d{1,2})|(\d{1,2})\s*-?\s*unit(?:ga|ni|dan)?)\b/i);
  if (unitPickMatch) {
    const requestedUnit = Number(unitPickMatch[1] || unitPickMatch[2]);
    if (requestedUnit >= 1 && requestedUnit <= 30) {
      state.cycle = createCycleState(requestedUnit, state.settings.cycleDays || 2);
      state.quizSession = { mode: "recite", pendingWord: null, questionType: null, askedAt: null };
      const chosenUnit = getUnit(requestedUnit);
      const nextQ = pickNextQuestion(state);
      state.quizSession.pendingWord = nextQ.wordObj.w;
      state.quizSession.questionType = nextQ.questionType;
      state.quizSession.askedAt = new Date().toISOString();
      return {
        reply: `📖 **${requestedUnit}-Unit: "${chosenUnit.title}" (${chosenUnit.titleUz})** tanlandi! Yangi 20 ta so'z va 2 kunlik muddat boshlandi.\n\n${formatQuestionPrompt(nextQ.wordObj, nextQ.questionType, 20)}`,
        speakText: nextQ.questionType === "uz_to_en" ? null : nextQ.wordObj.w,
        celebrate: false,
        summary: getCycleSummary(state),
      };
    }
  }

  // Check if user is asking for meaning of a specific word ("afraid nima degani")
  const lookupMatch = norm.match(/^([a-z]+)\s+(nima degani|tarjimasi|ma'nosi|manosi)/i);
  if (lookupMatch) {
    const found = unit.words.find((w) => w.w === lookupMatch[1].toLowerCase());
    if (found) {
      state.cycle.wordProgress[found.w].learned = true;
      return {
        reply: `📘 **${found.w}** ${found.ph} (${found.pos}.) — **${found.uz}**\nMa'nosi: ${found.en}\nMisol: _${found.ex}_ (${found.exUz})`,
        speakText: found.w,
        celebrate: false,
        summary: getCycleSummary(state),
      };
    }
  }

  // If cycle already passed and user wants next unit early
  if (state.cycle.passed && (action === "next_unit" || /\b(keyingi unit|keyingi 20|davom et)\b/i.test(norm))) {
    const nextNum = state.cycle.currentUnit >= 30 ? 1 : state.cycle.currentUnit + 1;
    state.cycle = createCycleState(nextNum, state.settings.cycleDays || 2);
    state.quizSession = { mode: "recite", pendingWord: null, questionType: null, askedAt: null };
    const nextUnit = getUnit(nextNum);
    const intro = `🚀 Zo'r! ${nextNum}-Unit: "${nextUnit.title}" (${nextUnit.titleUz}) boshlandi! Yangi 20 ta so'z va 2 kunlik muddat ishga tushdi.`;
    const nextQ = pickNextQuestion(state);
    state.quizSession.pendingWord = nextQ.wordObj.w;
    state.quizSession.questionType = nextQ.questionType;
    state.quizSession.askedAt = new Date().toISOString();
    return {
      reply: `${intro}\n\n${formatQuestionPrompt(nextQ.wordObj, nextQ.questionType, 20)}`,
      speakText: nextQ.wordObj.w,
      celebrate: false,
      summary: getCycleSummary(state),
    };
  }

  // Case 1: User begs AI to stop nagging before passing 20/20
  if (wantsStop && !state.cycle.passed) {
    const summary = getCycleSummary(state);
    if (!state.quizSession.pendingWord) {
      const nextQ = pickNextQuestion(state);
      if (nextQ) {
        state.quizSession.pendingWord = nextQ.wordObj.w;
        state.quizSession.questionType = nextQ.questionType;
        state.quizSession.askedAt = new Date().toISOString();
        speakText = nextQ.wordObj.w;
      }
    }
    const pendingObj = unit.words.find((w) => w.w === state.quizSession.pendingWord);
    const promptStr = pendingObj
      ? formatQuestionPrompt(pendingObj, state.quizSession.questionType, summary.remainingWords)
      : "";
    return {
      reply: `😤 Yo'q! Hali ${summary.remainingWords} ta so'zni aytib bermadingiz (${summary.passedCount}/20).\nBarcha 20 ta so'zni topshirmaguningizcha bildirishnomalarni to'xtatmayman va tinch qo'ymayman!\n\n${promptStr}`,
      speakText,
      celebrate: false,
      summary,
    };
  }

  // Case 2: Mode switches or teaching
  if (wantsLearn) {
    state.quizSession.mode = "learn";
    const unlearned = unit.words.filter((w) => !state.cycle.wordProgress[w.w]?.passed).slice(0, 5);
    if (unlearned.length === 0) {
      return {
        reply: `Siz bu unitdagi barcha 20 ta so'zni allaqachon topshirib bo'lgansiz! 🎉 Keyingi 20 ta so'zga o'tish uchun "Keyingi unit" ni bosing.`,
        speakText: null,
        celebrate: true,
        summary: getCycleSummary(state),
      };
    }
    for (const w of unlearned) {
      state.cycle.wordProgress[w.w].learned = true;
      state.cycle.wordProgress[w.w].lastSeenAt = new Date().toISOString();
    }
    const listText = unlearned
      .map((w, i) => `${i + 1}. **${w.w}** ${w.ph} (${w.pos}.) — **${w.uz}**\n   _${w.ex}_ (${w.exUz})`)
      .join("\n");
    return {
      reply: `📚 Mana ${unit.unit}-Unitdan navbatdagi ${unlearned.length} ta so'z (yodlab oling, so'ng "Imtihon" deb yozing!):\n\n${listText}\n\nTayyor bo'lsangiz "Imtihon" deb yozing — hoziroq tekshiraman!`,
      speakText: unlearned[0].w,
      celebrate: false,
      summary: getCycleSummary(state),
    };
  }

  if (wantsFreeChat) {
    state.quizSession.mode = "chat";
    state.quizSession.pendingWord = null;
    const sample = unit.words.slice(0, 4).map((w) => `**${w.w}** (${w.uz})`).join(", ");
    return {
      reply: `💬 Erkin suhbat rejimi yoqildi! Keling, shu unitdagi so'zlar (${sample}...) ishtirokida inglizcha yoki o'zbekcha gaplashamiz.\n\nSavol: How are you feeling today, and can you make one short sentence using **${unit.words[0].w}** or **${unit.words[1].w}**?`,
      speakText: `How are you feeling today? Try using ${unit.words[0].w}.`,
      celebrate: false,
      summary: getCycleSummary(state),
    };
  }

  // Case 3: Hint requested during active recitation
  if (wantsHelpHint && state.quizSession.pendingWord) {
    const wordObj = unit.words.find((w) => w.w === state.quizSession.pendingWord);
    if (wordObj) {
      const firstLetters = wordObj.w.slice(0, 2) + "...";
      const hintMsg =
        state.quizSession.questionType === "en_to_uz"
          ? `💡 Yordam: "${wordObj.w}" so'zi gapda shunday keladi: "${wordObj.ex}" — ma'nosi "${wordObj.uz.slice(0, 3)}..." bilan boshlanadi.`
          : `💡 Yordam: Inglizcha so'z "${firstLetters}" (${wordObj.w.length} harf, ${wordObj.ph}) deb boshlanadi. Ma'nosi: ${wordObj.en}.`;
      return {
        reply: hintMsg,
        speakText: wordObj.w,
        celebrate: false,
        summary: getCycleSummary(state),
      };
    }
  }

  // Case 4: Free chat mode (with optional Gemini LLM + target word detection)
  if (state.quizSession.mode === "chat" && !wantsRecite) {
    const usedTargets = unit.words.filter((w) => new RegExp(`\\b${w.w}\\b`, "i").test(msg));
    if (usedTargets.length > 0) {
      for (const t of usedTargets) {
        state.cycle.wordProgress[t.w].learned = true;
      }
      replyParts.push(`👏 Ajoyib! Suhbatda unit so'zlaridan foydalandingiz: ${usedTargets.map((t) => `**${t.w}**`).join(", ")}.`);
    }

    const geminiText = await callOptionalGemini(
      state.settings.geminiApiKey,
      `You are a friendly bilingual (Uzbek + simple English) vocabulary coach for 4000 Essential English Words Book 1 Unit ${unit.unit}. Target words: ${unit.words.map((w) => `${w.w}=${w.uz}`).join(", ")}. Reply briefly in Uzbek + 1-2 simple English sentences using 1-2 target words, and encourage the user to practice or say "Imtihon" when ready to recite all 20 words.`,
      msg
    );

    if (geminiText) {
      replyParts.push(geminiText);
    } else {
      const nextPractice = unit.words.find((w) => !state.cycle.wordProgress[w.w]?.passed) || unit.words[0];
      replyParts.push(
        `Yaxshi fikr! Endi mana bu so'zni ham gapda ishlatib ko'ring: **${nextPractice.w}** (${nextPractice.uz}).\nMasalan: _"${nextPractice.ex}"_\n\nAgar 20 ta so'zni topshirib tinchlik olishga tayyor bo'lsangiz, **"Imtihon"** deb yozing!`
      );
      speakText = nextPractice.ex;
    }

    return {
      reply: replyParts.join("\n\n"),
      speakText,
      celebrate: false,
      summary: getCycleSummary(state),
    };
  }

  // Case 5: Recitation / Quiz Mode (Default & Accountability Enforcer)
  state.quizSession.mode = "recite";

  if (wantsRecite || !state.quizSession.pendingWord) {
    const specificObj = targetWord ? unit.words.find((w) => w.w === targetWord) : null;
    const nextQ = specificObj
      ? { wordObj: specificObj, questionType: "en_to_uz" }
      : pickNextQuestion(state);
    if (!nextQ) {
      state.cycle.passed = true;
      return {
        reply: `🏆 Tabriklayman! ${unit.unit}-Unitdagi barcha 20 ta so'zni a'lo darajada topshirdingiz! Endi bildirishnomalar to'xtatildi. Keyingi 20 ta so'z 2 kundan keyin boshlanadi (yoki xohlasangiz hoziroq keyingi unitga o'ting).`,
        speakText: "Congratulations! You passed all twenty words!",
        celebrate: true,
        summary: getCycleSummary(state),
      };
    }
    state.quizSession.pendingWord = nextQ.wordObj.w;
    state.quizSession.questionType = nextQ.questionType;
    state.quizSession.askedAt = new Date().toISOString();
    const summary = getCycleSummary(state);
    return {
      reply: `📝 Qani, ${unit.unit}-Unit imtihoni! Barcha 20 ta so'zni aytib bermaguningizcha tinch qo'ymayman!\n\n${formatQuestionPrompt(nextQ.wordObj, nextQ.questionType, summary.remainingWords)}`,
      speakText: nextQ.questionType === "uz_to_en" ? null : nextQ.wordObj.w,
      celebrate: false,
      summary,
    };
  }

  // Evaluate user's answer for pendingWord
  const pendingObj = unit.words.find((w) => w.w === state.quizSession.pendingWord);
  if (!pendingObj) {
    state.quizSession.pendingWord = null;
    return handleAiConversation(state, msg, { action: "recite" });
  }

  const prog = state.cycle.wordProgress[pendingObj.w];
  prog.attempts += 1;
  prog.learned = true;
  prog.lastSeenAt = new Date().toISOString();

  const isCorrect = evaluateWordAnswer(
    pendingObj,
    msg,
    state.quizSession.questionType,
    state.settings.tutorStrictness
  );

  if (isCorrect) {
    prog.correctCount += 1;
    prog.passed = true;
    replyParts.push(
      `✅ To'g'ri! **${pendingObj.w}** ${pendingObj.ph} = **${pendingObj.uz}**.\nMisol: _${pendingObj.ex}_`
    );
  } else {
    replyParts.push(
      `❌ Unchalik to'g'ri emas.\nTo'g'ri javob: **${pendingObj.w}** ${pendingObj.ph} = **${pendingObj.uz}** (${pendingObj.en}).\nMisol: _${pendingObj.ex}_ — bu so'zni yana bir bor qayta so'rayman!`
    );
  }

  // Check if all 20 words are now passed!
  const remainingWords = getUnpassedWords(state);
  if (remainingWords.length === 0) {
    state.cycle.passed = true;
    state.cycle.completedAt = new Date().toISOString();
    state.cycle.snoozedUntil = null;
    const nextStart = new Date(
      Date.now() + (state.settings.cycleDays || 2) * 24 * 60 * 60 * 1000
    ).toISOString();
    state.cycle.nextCycleStartsAt = nextStart;

    state.quizSession.pendingWord = null;
    state.quizSession.questionType = null;

    if (!state.stats.completedUnits.includes(unit.unit)) {
      state.stats.completedUnits.push(unit.unit);
    }
    state.stats.totalCyclesCompleted += 1;
    state.stats.totalWordsMastered = state.stats.completedUnits.length * 20;
    state.stats.streak += 1;
    state.stats.history.unshift({
      unit: unit.unit,
      title: unit.title,
      completedAt: state.cycle.completedAt,
      nagsBeforePass: state.cycle.nagCount || 0,
    });
    state.stats.history = state.stats.history.slice(0, 30);

    celebrate = true;
    replyParts.push(
      `🎉🏆 BARAKALLA! ${unit.unit}-Unitdagi barcha **20/20 ta so'zni** muvaffaqiyatli aytib berdingiz!\n🔕 Endi tinch qo'ydim — bildirishnomalar to'xtatildi!\n📅 Keyingi 20 ta so'z (${unit.unit >= 30 ? 1 : unit.unit + 1}-Unit) 2 kundan keyin avtomatik boshlanadi.`
    );
    speakText = "Congratulations! All twenty words mastered!";
  } else {
    const nextQ = pickNextQuestion(state, isCorrect ? null : pendingObj.w);
    state.quizSession.pendingWord = nextQ.wordObj.w;
    state.quizSession.questionType = nextQ.questionType;
    state.quizSession.askedAt = new Date().toISOString();
    replyParts.push(formatQuestionPrompt(nextQ.wordObj, nextQ.questionType, remainingWords.length));
    speakText = nextQ.questionType === "uz_to_en" ? null : nextQ.wordObj.w;
  }

  return {
    reply: replyParts.join("\n\n"),
    speakText,
    celebrate,
    summary: getCycleSummary(state),
  };
}
