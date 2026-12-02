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

export function toSpeakableUz(text) {
  return String(text || "")
    .replace(/\/[^/\n]+\//g, "") // drop /IPA/
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/_(.+?)_/g, "$1")
    .replace(/\[[^\]]+\]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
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

  if (bareIn.includes(bareTarget) && bareTarget.length >= 3) return true;

  const maxDist = strictness === "strict" ? 1 : bareTarget.length >= 6 ? 2 : 1;
  if (levenshtein(bareIn, bareTarget) <= maxDist) return true;

  const tokens = bareIn.split(" ").filter((t) => t.length >= 3);
  return tokens.some((tok) => levenshtein(tok, bareTarget) <= 1);
}

export function evaluateWordAnswer(wordObj, userInput, questionType = "uz_to_en", strictness = "normal") {
  if (questionType === "en_to_uz") {
    const uzCandidates = [wordObj.uz, ...(wordObj.alts || [])];
    return uzCandidates.some((cand) => fuzzyMatch(userInput, cand, strictness));
  }
  // uz_to_en & sentence_uz & sentence: user answers/speaks in English!
  return fuzzyMatch(userInput, wordObj.w, strictness);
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
  pool.sort((a, b) => {
    const pa = state.cycle.wordProgress[a.w]?.attempts || 0;
    const pb = state.cycle.wordProgress[b.w]?.attempts || 0;
    return pa - pb;
  });
  const chosen = pool[0];
  // AI speaks Uzbek, user speaks/writes English
  const types = ["uz_to_en", "sentence_uz"];
  const attempts = state.cycle.wordProgress[chosen.w]?.attempts || 0;
  const qType = types[attempts % types.length];
  return { wordObj: chosen, questionType: qType };
}

function formatQuestionPrompt(wordObj, questionType, remaining) {
  if (questionType === "sentence_uz") {
    return {
      text: `🎯 [${remaining} ta so'z qoldi]\nO'zbekchasi: **"${wordObj.uz}"**\nMisol: _"${wordObj.exUz}"_\nInglizchasini ayting!`,
      speakUz: `${wordObj.uz} — inglizchasi nima?`,
    };
  }
  return {
    text: `🎯 [${remaining} ta so'z qoldi]\nO'zbekchasi: **"${wordObj.uz}"**\nInglizchasini ayting!`,
    speakUz: `${wordObj.uz} — inglizchasi nima?`,
  };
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
  const action = options.action || null;
  const targetWord = options.targetWord || null;

  const replyParts = [];
  const speakUzParts = [];
  let speakText = null;
  let celebrate = false;

  // Clear chat history via /clean (or /clear) command without erasing study progress
  if (action === "clean" || /^\/(clean|clear)\b/i.test(msg)) {
    state.chatHistory = [];
    const summary = getCycleSummary(state);
    let qFmt = null;
    if (!summary.passed) {
      let pendingObj = state.quizSession.pendingWord
        ? unit.words.find((w) => w.w === state.quizSession.pendingWord)
        : null;
      if (!pendingObj || state.cycle.wordProgress[pendingObj.w]?.passed) {
        const nextQ = pickNextQuestion(state);
        if (nextQ) {
          state.quizSession.pendingWord = nextQ.wordObj.w;
          state.quizSession.questionType = nextQ.questionType;
          state.quizSession.askedAt = new Date().toISOString();
          pendingObj = nextQ.wordObj;
        }
      }
      if (pendingObj) {
        qFmt = formatQuestionPrompt(pendingObj, state.quizSession.questionType, summary.remainingWords);
      }
    }
    const reply = qFmt
      ? `🧹 Chat tozalandi! (${summary.passedCount}/20 topshirildi)\n\n${qFmt.text}`
      : `🧹 Chat tozalandi! ${summary.unit}-Unit (20/20) topshirilgan.`;
    return {
      clearChat: true,
      reply,
      speakUz: qFmt ? `Chat tozalandi. ${qFmt.speakUz}` : toSpeakableUz(reply),
      speakText: null,
      celebrate: false,
      summary,
    };
  }

  const wantsStop = /\b(tinch qo'?y|to'?xtat|uxla|bas qil|stop|jim)\b/i.test(norm);
  const wantsHelpHint = /^(yordam|hint|bilmayman|ayt|osonlashtir|\?)$/i.test(norm) || action === "hint";
  const wantsLearn = action === "learn" || /\b(o'?rgat|yodlat|boshla|dars|so'?zlar)\b/i.test(norm);
  const wantsRecite = action === "recite" || /\b(imtihon|topshir|aytib ber|tekshir|savol ber|sinov)\b/i.test(norm);
  const wantsFreeChat = action === "chat" || /\b(suhbat|gaplash|dialog)\b/i.test(norm);

  // Switch unit in chat ("5-unit", "unit 12")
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
      const qFmt = formatQuestionPrompt(nextQ.wordObj, nextQ.questionType, 20);
      const reply = `📖 **${requestedUnit}-Unit: "${chosenUnit.titleUz}"** tanlandi! Men o'zbekcha so'rayman, siz ingliz tilida javob bering.\n\n${qFmt.text}`;
      return {
        reply,
        speakUz: `${requestedUnit}-Unit tanlandi. ${qFmt.speakUz}`,
        speakText: null,
        celebrate: false,
        summary: getCycleSummary(state),
      };
    }
  }

  // Meaning lookup ("afraid nima degani")
  const lookupMatch = norm.match(/^([a-z]+)\s+(nima degani|tarjimasi|ma'nosi|manosi)/i);
  if (lookupMatch) {
    const found = unit.words.find((w) => w.w === lookupMatch[1].toLowerCase());
    if (found) {
      state.cycle.wordProgress[found.w].learned = true;
      const reply = `📘 **${found.w}** ${found.ph} (${found.pos}.) — **${found.uz}**\nMa'nosi: ${found.en}\nMisol: _${found.ex}_ (${found.exUz})`;
      return {
        reply,
        speakUz: `"${found.w}" so'zining o'zbekcha ma'nosi ${found.uz} degani.`,
        speakText: found.w,
        celebrate: false,
        summary: getCycleSummary(state),
      };
    }
  }

  // Next unit early when passed
  if (state.cycle.passed && (action === "next_unit" || /\b(keyingi unit|keyingi 20|davom et)\b/i.test(norm))) {
    const nextNum = state.cycle.currentUnit >= 30 ? 1 : state.cycle.currentUnit + 1;
    state.cycle = createCycleState(nextNum, state.settings.cycleDays || 2);
    state.quizSession = { mode: "recite", pendingWord: null, questionType: null, askedAt: null };
    const nextUnit = getUnit(nextNum);
    const nextQ = pickNextQuestion(state);
    state.quizSession.pendingWord = nextQ.wordObj.w;
    state.quizSession.questionType = nextQ.questionType;
    state.quizSession.askedAt = new Date().toISOString();
    const qFmt = formatQuestionPrompt(nextQ.wordObj, nextQ.questionType, 20);
    const reply = `🚀 Zo'r! ${nextNum}-Unit ("${nextUnit.titleUz}") boshlandi! Men o'zbekcha gapiraman, siz inglizcha ayting.\n\n${qFmt.text}`;
    return {
      reply,
      speakUz: `Yangi ${nextNum}-unit boshlandi. ${qFmt.speakUz}`,
      speakText: null,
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
      }
    }
    const pendingObj = unit.words.find((w) => w.w === state.quizSession.pendingWord);
    const qFmt = pendingObj
      ? formatQuestionPrompt(pendingObj, state.quizSession.questionType, summary.remainingWords)
      : { text: "", speakUz: "" };
    const reply = `😤 Yo'q! Hali ${summary.remainingWords} ta so'zni inglizchada aytib bermadingiz (${summary.passedCount}/20).\nBarcha 20 ta so'zni topshirmaguningizcha tinch qo'ymayman!\n\n${qFmt.text}`;
    return {
      reply,
      speakUz: `Yo'q! Hali ${summary.remainingWords} ta so'z qoldi. Tinch qo'ymayman! ${qFmt.speakUz}`,
      speakText: null,
      celebrate: false,
      summary,
    };
  }

  // Case 2: Teach Mode (AI explains in Uzbek + invites English answer)
  if (wantsLearn) {
    state.quizSession.mode = "learn";
    const unlearned = unit.words.filter((w) => !state.cycle.wordProgress[w.w]?.passed).slice(0, 5);
    if (unlearned.length === 0) {
      const reply = `Siz bu unitdagi barcha 20 ta so'zni allaqachon topshirib bo'lgansiz! 🎉 Keyingi 20 ta so'zga o'tish uchun "Keyingi unit" ni bosing.`;
      return {
        reply,
        speakUz: toSpeakableUz(reply),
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
      .map((w, i) => `${i + 1}. **${w.uz}** — **${w.w}** ${w.ph}\n   _${w.exUz}_ → _${w.ex}_`)
      .join("\n");
    const uzSpeech = unlearned.map((w) => `${w.uz} — inglizchasi ${w.w}`).join(". ");
    return {
      reply: `📚 Mana ${unit.unit}-Unitdan ${unlearned.length} ta so'z (yodlab oling, so'ng "Imtihon" deb yozing!):\n\n${listText}\n\nTayyor bo'lsangiz **"Imtihon"** deb bosing — men o'zbekcha so'rayman, siz inglizcha javob berasiz!`,
      speakUz: `Mana navbatdagi ${unlearned.length} ta so'z: ${uzSpeech}. Tayyor bo'lsangiz Imtihon tugmasini bosing.`,
      speakText: unlearned[0].w,
      celebrate: false,
      summary: getCycleSummary(state),
    };
  }

  // Case 2b: Free Chat Mode — AI ALWAYS speaks Uzbek, User speaks English!
  if (wantsFreeChat) {
    state.quizSession.mode = "chat";
    state.quizSession.pendingWord = null;
    const w1 = unit.words[0];
    const w2 = unit.words[1];
    const reply = `💬 Suhbat rejimi yoqildi!\nMen sizga **o'zbekcha gapiraman**, siz esa menga **inglizcha javob bering** (mikrofonni bosing yoki yozing).\n\nSavolim: Bugun kayfiyatingiz qanday? **"${w1.uz}"** (${w1.w}) yoki **"${w2.uz}"** (${w2.w}) so'zini ishlatib ingliz tilida bitta gap ayting!`;
    return {
      reply,
      speakUz: `Suhbat rejimi yoqildi. Men sizga o'zbekcha gapiraman, siz menga ingliz tilida javob bering. Bugun kayfiyatingiz qanday? "${w1.uz}" yoki "${w2.uz}" so'zini qo'shib inglizcha bitta gap ayting.`,
      speakText: null,
      celebrate: false,
      summary: getCycleSummary(state),
    };
  }

  // Case 3: Hint requested during active recitation (in Uzbek)
  if (wantsHelpHint && state.quizSession.pendingWord) {
    const wordObj = unit.words.find((w) => w.w === state.quizSession.pendingWord);
    if (wordObj) {
      const firstLetters = wordObj.w.slice(0, 2);
      const reply = `💡 Yordam: "${wordObj.uz}" so'zining inglizchasi "${firstLetters}..." deb boshlanadi (${wordObj.w.length} ta harf). Misol: "${wordObj.exUz}"`;
      return {
        reply,
        speakUz: `Yordam: "${wordObj.uz}" so'zining inglizchasi "${firstLetters}" harflari bilan boshlanadi, jami ${wordObj.w.length} ta harf.`,
        speakText: null,
        celebrate: false,
        summary: getCycleSummary(state),
      };
    }
  }

  // Case 4: Free chat conversation — AI speaks ONLY Uzbek, evaluates User's English!
  if (state.quizSession.mode === "chat" && !wantsRecite) {
    const usedTargets = unit.words.filter((w) => new RegExp(`\\b${w.w}\\b`, "i").test(msg));
    if (usedTargets.length > 0) {
      for (const t of usedTargets) {
        state.cycle.wordProgress[t.w].learned = true;
      }
      const praise = `👏 Ajoyib! Inglizcha gapingizda unit so'zini to'g'ri ishlatdingiz: ${usedTargets.map((t) => `**${t.w}** (${t.uz})`).join(", ")}.`;
      replyParts.push(praise);
      speakUzParts.push(`Ajoyib! Inglizcha gapingizda ${usedTargets.map((t) => t.uz).join(" va ")} so'zini to'g'ri ishlatdingiz.`);
    }

    const geminiText = await callOptionalGemini(
      state.settings.geminiApiKey,
      `You are an Uzbek-speaking English vocabulary tutor. CRITICAL RULE: Write your ENTIRE reply ONLY in natural Uzbek (Latin script). NEVER write full replies in English. The user is speaking/writing to you in English to practice Unit ${unit.unit} words (${unit.words.map((w) => `${w.w}=${w.uz}`).join(", ")}). Respond to what the user said in English: briefly praise or gently correct their English in Uzbek, and ask a friendly follow-up question in Uzbek inviting them to reply in English using 1-2 target words.`,
      msg
    );

    if (geminiText) {
      replyParts.push(geminiText);
      speakUzParts.push(toSpeakableUz(geminiText));
    } else {
      const nextPractice =
        unit.words.find((w) => !state.cycle.wordProgress[w.w]?.passed && !usedTargets.includes(w)) ||
        unit.words[0];
      const hasEnglish = /[a-z]{2,}/i.test(msg);
      const replyFollow = hasEnglish
        ? `Yaxshi inglizcha javob! Endi **"${nextPractice.uz}"** (inglizchasi: **${nextPractice.w}**) so'zini ishlatib yana bitta inglizcha gap aytib bering-chi?\nMasalan: _"${nextPractice.exUz}"_\n\nAgar 20 ta so'zdan imtihon topshirishga tayyor bo'lsangiz, **"Imtihon"** tugmasini bosing!`
        : `Iltimos, menga ingliz tilida javob bering (ovozda yoki yozib)! Masalan, **"${nextPractice.uz}"** (${nextPractice.w}) so'zi bilan bitta inglizcha gap ayting.`;
      replyParts.push(replyFollow);
      speakUzParts.push(
        hasEnglish
          ? `Yaxshi javob! Endi "${nextPractice.uz}", ya'ni ${nextPractice.w} so'zini ishlatib inglizcha yana bitta gap ayting.`
          : `Iltimos, menga ingliz tilida javob bering. "${nextPractice.uz}" so'zini ishlatib bitta inglizcha gap ayting.`
      );
      speakText = nextPractice.w;
    }

    return {
      reply: replyParts.join("\n\n"),
      speakUz: speakUzParts.join(" "),
      speakText,
      celebrate: false,
      summary: getCycleSummary(state),
    };
  }

  // Case 5: Recitation / Quiz Mode (AI speaks Uzbek, User speaks/answers in English)
  state.quizSession.mode = "recite";

  if (wantsRecite || !state.quizSession.pendingWord) {
    const specificObj = targetWord ? unit.words.find((w) => w.w === targetWord) : null;
    const nextQ = specificObj
      ? { wordObj: specificObj, questionType: "uz_to_en" }
      : pickNextQuestion(state);
    if (!nextQ) {
      state.cycle.passed = true;
      const reply = `🏆 Tabriklayman! ${unit.unit}-Unitdagi barcha 20 ta so'zni a'lo darajada inglizchada aytib berdingiz! Endi bildirishnomalar to'xtatildi.`;
      return {
        reply,
        speakUz: `Tabriklayman! ${unit.unit}-unitdagi barcha yigirmata so'zni a'lo darajada topshirdingiz! Endi tinch qo'ydim.`,
        speakText: null,
        celebrate: true,
        summary: getCycleSummary(state),
      };
    }
    state.quizSession.pendingWord = nextQ.wordObj.w;
    state.quizSession.questionType = nextQ.questionType;
    state.quizSession.askedAt = new Date().toISOString();
    const summary = getCycleSummary(state);
    const qFmt = formatQuestionPrompt(nextQ.wordObj, nextQ.questionType, summary.remainingWords);
    return {
      reply: `📝 Qani, ${unit.unit}-Unit imtihoni! Men o'zbekcha so'rayman, siz ingliz tilida ayting:\n\n${qFmt.text}`,
      speakUz: `${unit.unit}-unit imtihoni. ${qFmt.speakUz}`,
      speakText: null,
      celebrate: false,
      summary,
    };
  }

  // Evaluate user's English answer for pendingWord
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
      `✅ To'g'ri! **${pendingObj.uz}** = **${pendingObj.w}** ${pendingObj.ph}\nMisol: _${pendingObj.ex}_`
    );
    speakUzParts.push(`To'g'ri!`);
  } else {
    replyParts.push(
      `❌ Xato! **${pendingObj.uz}** inglizchada **${pendingObj.w}** ${pendingObj.ph} bo'ladi.\nBu so'zni keyin yana so'rayman!`
    );
    speakUzParts.push(`Xato. ${pendingObj.uz} inglizchada ${pendingObj.w} bo'ladi.`);
  }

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
      `🎉🏆 BARAKALLA! ${unit.unit}-Unitdagi barcha **20/20 ta so'zni** inglizchada muvaffaqiyatli aytib berdingiz!\n🔕 Endi tinch qo'ydim — bildirishnomalar to'xtatildi!\n📅 Keyingi 20 ta so'z (${unit.unit >= 30 ? 1 : unit.unit + 1}-Unit) 2 kundan keyin avtomatik boshlanadi.`
    );
    speakUzParts.push(
      `Barakalla! ${unit.unit}-unitdagi barcha yigirmata so'zni muvaffaqiyatli topshirdingiz! Endi bildirishnomalar to'xtatildi.`
    );
    speakText = "Congratulations! All twenty words mastered!";
  } else {
    const nextQ = pickNextQuestion(state, isCorrect ? null : pendingObj.w);
    state.quizSession.pendingWord = nextQ.wordObj.w;
    state.quizSession.questionType = nextQ.questionType;
    state.quizSession.askedAt = new Date().toISOString();
    const qFmt = formatQuestionPrompt(nextQ.wordObj, nextQ.questionType, remainingWords.length);
    replyParts.push(qFmt.text);
    speakUzParts.push(qFmt.speakUz);
  }

  return {
    reply: replyParts.join("\n\n"),
    speakUz: speakUzParts.join(" "),
    speakText,
    celebrate,
    summary: getCycleSummary(state),
  };
}
