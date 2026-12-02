const $ = (id) => document.getElementById(id);

let appState = null;
let swReg = null;
let recognition = null;
let isListening = false;
let titleFlashTimer = null;
const BASE_TITLE = "Essential AI Mentor — Har 2 kunda 20 ta so'z";

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function formatRichText(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/_(.+?)_/g, "<em>$1</em>");
}

function formatDuration(ms) {
  if (ms <= 0) return "Muddat tugagan!";
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, "0")).join(":");
}

function playAlertTone(urgent = false) {
  if (!appState?.settings?.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const freqs = urgent ? [587.33, 880, 587.33, 880] : [523.25, 659.25];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.12, ctx.currentTime + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.14);
    });
  } catch {
    // audio context blocked before interaction
  }
}

let cachedVoices = [];

function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  cachedVoices = window.speechSynthesis.getVoices() || [];
  const uzVoice = cachedVoices.find((v) => /^uz\b/i.test(v.lang));
  const hint = $("voiceStatusHint");
  if (hint) {
    hint.textContent = uzVoice
      ? `🔊 AI ovozi: ${uzVoice.name} (uz-UZ)`
      : "🔊 AI ovozi: O'zbekcha (uz-UZ · Chrome/Edge)";
  }
}

if ("speechSynthesis" in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}

function cleanTextForSpeech(text) {
  return String(text || "")
    .replace(/\/[^/\n]+\//g, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/_(.+?)_/g, "$1")
    .replace(/\[[^\]]+\]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function speakText(text, lang = "uz-UZ", onFinished = null) {
  const clean = cleanTextForSpeech(text);
  if (!clean || !("speechSynthesis" in window)) {
    if (onFinished) onFinished();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(clean);
    const voices = cachedVoices.length ? cachedVoices : window.speechSynthesis.getVoices();
    const shortLang = lang.split("-")[0].toLowerCase();
    const matched =
      voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(shortLang));
    if (matched) utter.voice = matched;
    utter.lang = lang;
    utter.rate = shortLang === "uz" ? 0.96 : 0.92;
    if (onFinished) {
      utter.onend = () => onFinished();
      utter.onerror = () => onFinished();
    }
    window.speechSynthesis.speak(utter);
  } catch {
    if (onFinished) onFinished();
  }
}

function updateTabAlert(summary) {
  if (titleFlashTimer) {
    clearInterval(titleFlashTimer);
    titleFlashTimer = null;
  }
  if (!summary || summary.passed) {
    document.title = `✅ Topshirildi | ${BASE_TITLE}`;
    return;
  }
  let toggle = false;
  titleFlashTimer = setInterval(() => {
    toggle = !toggle;
    document.title = toggle
      ? `🔴 ${summary.remainingWords} ta so'z qoldi! — Essential AI`
      : BASE_TITLE;
  }, 1500);
}

function renderHeaderAndBanner() {
  if (!appState) return;
  const { summary, unit } = appState;
  const sel = $("unitSelect");
  if (sel && Array.isArray(appState.unitsOverview)) {
    sel.innerHTML = appState.unitsOverview
      .map(
        (u) =>
          `<option value="${u.unit}" ${u.unit === unit.unit ? "selected" : ""}>${u.completed ? "✅ " : ""}${u.unit}-Unit: ${escapeHtml(u.titleUz)}</option>`
      )
      .join("");
  }
  $("metricProgress").textContent = `${summary.passedCount} / ${summary.totalWords} so'z`;
  $("progressFill").style.width = `${Math.round((summary.passedCount / summary.totalWords) * 100)}%`;
  $("nagCounterBadge").textContent = `${summary.nagCount} ta eslatma yuborildi`;

  const nagCard = $("nagStatusCard");
  const banner = $("urgentBanner");

  if (summary.passed) {
    nagCard.className = "metric-card nag-card is-passed";
    $("metricNag").textContent = "Tinch qo'ydi ✅";
    banner.className = "urgent-banner passed";
    $("urgentIcon").textContent = "🏆";
    $("urgentTitle").textContent = `${unit.unit}-Unit (20/20) muvaffaqiyatli topshirildi!`;
    $("urgentDesc").textContent = "Bildirishnomalar to'xtatildi. Keyingi 20 ta so'z 2 kundan keyin boshlanadi.";
    $("chipNextUnit").classList.remove("hidden");
  } else {
    nagCard.className = "metric-card nag-card is-nagging";
    $("metricNag").textContent = summary.snoozedUntil ? "Tanaffusda ⏸️" : "Tinch qo'ymaydi 🔔";
    banner.className = "urgent-banner";
    $("urgentIcon").textContent = summary.isOverdue ? "🚨" : "⏰";
    $("urgentTitle").textContent = summary.isOverdue
      ? `Muddat tugadi! Hali ${summary.remainingWords} ta so'z topshirilmadi!`
      : `${unit.unit}-Unit: ${summary.remainingWords} ta so'zni aytib bering!`;
    $("urgentDesc").textContent = `Har ${appState.settings.nagIntervalMinutes} daqiqada uvidavleniya keladi — 20/20 topshirmaguningizcha tinch qo'ymayman!`;
    $("chipNextUnit").classList.add("hidden");
  }

  updateTabAlert(summary);
}

function renderChat() {
  const feed = $("chatFeed");
  feed.innerHTML = "";
  for (const m of appState.chatHistory || []) {
    const div = document.createElement("div");
    div.className = `msg ${m.role === "user" ? "user" : "ai"}`;
    const body = document.createElement("div");
    body.innerHTML = formatRichText(m.text);
    div.appendChild(body);

    const foot = document.createElement("div");
    foot.className = "msg-actions";
    const timeStr = new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    foot.innerHTML = `<span>${m.role === "user" ? "Siz" : "Essential AI"} · ${timeStr}</span>`;
    if (m.role === "ai") {
      const btnUz = document.createElement("button");
      btnUz.type = "button";
      btnUz.className = "btn-speak-mini";
      btnUz.textContent = "🔊 O'zbekcha";
      btnUz.onclick = () => speakText(m.speakUz || m.text, "uz-UZ");
      foot.appendChild(btnUz);
    }
    div.appendChild(foot);
    feed.appendChild(div);
  }
  feed.scrollTop = feed.scrollHeight;

  const mode = appState.quizSession?.mode || "recite";
  $("pillRecite").classList.toggle("active", mode === "recite");
  $("pillLearn").classList.toggle("active", mode === "learn");
  $("pillChat").classList.toggle("active", mode === "chat");
}

function renderWords() {
  const container = $("wordsView");
  const hideUz = $("toggleHideUz").checked;
  container.innerHTML = "";

  for (const item of appState.unit.words) {
    const card = document.createElement("article");
    const passed = Boolean(item.progress?.passed);
    card.className = `word-card ${passed ? "passed" : ""}`;

    card.innerHTML = `
      <div class="word-head">
        <div>
          <div class="word-title">${escapeHtml(item.w)}</div>
          <div class="word-meta">${escapeHtml(item.ph)} · <em>${escapeHtml(item.pos)}.</em></div>
        </div>
        <button type="button" class="btn-speak-mini" title="Talaffuzni eshitish">🔊</button>
      </div>
      <div class="word-uz ${hideUz ? "masked" : ""}">${escapeHtml(item.uz)}</div>
      <div class="word-en">${escapeHtml(item.en)}</div>
      <div class="word-ex">
        <div>"${escapeHtml(item.ex)}"</div>
        <div class="word-meta" style="margin-top:2px;">${escapeHtml(item.exUz)}</div>
      </div>
      <div class="word-foot">
        <span class="status-tag ${passed ? "passed" : ""}">
          ${passed ? "✅ Topshirildi" : item.progress?.learned ? "📖 Ko'rildi" : "⏳ Kutilmoqda"}
        </span>
        <button type="button" class="btn-speak-mini mark-btn">${passed ? "Yana mashq" : "Yodladim"}</button>
      </div>
    `;

    card.querySelector(".btn-speak-mini").onclick = () => speakText(`${item.w}. ${item.ex}`, "en-US");
    card.querySelector(".mark-btn").onclick = async () => {
      if (!passed) {
        await postJson("/api/words/mark", { word: item.w, learned: true });
      }
      if (window.innerWidth <= 760) {
        $("mobShowAi").click();
      }
      await sendChat(`"${item.w}" so'zini tekshirib ko'ring`, "recite", item.w);
    };
    container.appendChild(card);
  }
}

function renderUnits() {
  const container = $("unitsView");
  container.innerHTML = "";
  for (const u of appState.unitsOverview) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `unit-tile ${u.active ? "active" : ""} ${u.completed ? "completed" : ""}`;
    btn.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>${u.unit}-Unit</strong>
        <span>${u.completed ? "✅" : u.active ? "🔥" : "📘"}</span>
      </div>
      <div style="font-size:13px;font-weight:600;">${escapeHtml(u.title)}</div>
      <div style="font-size:12px;color:var(--muted);">${escapeHtml(u.titleUz)} · ${u.wordCount} so'z</div>
    `;
    btn.onclick = async () => {
      await selectUnit(u.unit);
      $("tabWords").click();
      if (window.innerWidth <= 760) {
        $("mobShowDeck").click();
      }
    };
    container.appendChild(btn);
  }
}

function renderAll() {
  renderHeaderAndBanner();
  renderChat();
  renderWords();
  renderUnits();
  if (!$("mobileModal").classList.contains("hidden")) {
    refreshMobileModal();
  }
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  return res.json();
}

async function selectUnit(unitNumber) {
  const res = await postJson("/api/cycle/select", { unit: Number(unitNumber) });
  if (res?.payload) {
    appState = res.payload;
    renderAll();
  }
}

async function sendChat(message, action = null, targetWord = null) {
  const trimmed = String(message || "").trim();
  if (!trimmed && !action) return;

  $("btnSend").disabled = true;
  try {
    const data = await postJson("/api/chat", { message: trimmed, action, targetWord });
    if (data?.payload) {
      appState = data.payload;
      renderAll();
      if (data.celebrate) {
        playAlertTone(false);
      }
      if (appState.settings.voiceAutoSpeak) {
        const uzSpeech = data.speakUz || data.reply;
        const autoListen = $("toggleAutoListen")?.checked && recognition && !data.celebrate;
        speakText(uzSpeech, "uz-UZ", () => {
          if (autoListen && !isListening) {
            try {
              recognition.lang = $("speechLang").value || "en-US";
              recognition.start();
            } catch {}
          }
        });
      }
    }
  } finally {
    $("btnSend").disabled = false;
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

async function ensurePushNotifications(triggerTest = false, allowPrompt = true) {
  if (!window.isSecureContext && triggerTest) {
    alert(
      "Diqqat: Telefonda brauzer bildirishnomasi va mikrofon ishlashi uchun HTTPS havola kerak!\n\nYuqoridagi '📱 Telefondan kirish' tugmasini bosib, Global HTTPS havola (https://...trycloudflare.com) orqali kiring."
    );
  }
  if ("Notification" in window && Notification.permission !== "granted") {
    if (!allowPrompt) {
      $("btnTestNotify").textContent = "🔔 Uvidavleniyani Yoqish";
      return;
    }
    await Notification.requestPermission();
  }
  if ("Notification" in window && Notification.permission === "granted") {
    $("btnTestNotify").textContent = "🔔 Uvidavleniya Sinash";
  }
  if (swReg && appState?.vapidPublicKey && "PushManager" in window && Notification.permission === "granted") {
    try {
      let sub = await swReg.pushManager.getSubscription();
      if (!sub) {
        sub = await swReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(appState.vapidPublicKey),
        });
      }
      await postJson("/api/push/subscribe", sub.toJSON());
    } catch (err) {
      console.warn("Web Push subscribe warning:", err);
    }
  }
  if (triggerTest) {
    const res = await postJson("/api/push/test", {});
    if (res?.payload) {
      appState = res.payload;
      renderAll();
    }
    if (res?.passed) {
      alert(res.message);
    } else if (res?.notification && appState?.isCloudHosted) {
      showClientNotification(res.notification);
    }
  }
}

function showClientNotification(payload) {
  playAlertTone(true);
  if ("Notification" in window && Notification.permission === "granted") {
    if (swReg?.showNotification) {
      swReg.showNotification(payload.title, {
        body: payload.body,
        icon: "/icon.svg",
        tag: "essential-relentless-nag",
        renotify: true,
        requireInteraction: true,
      });
    } else {
      new Notification(payload.title, { body: payload.body, icon: "/icon.svg" });
    }
  }
}

function setupSpeechRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    $("btnMic").title = "Brauzeringiz ovoz kiritishni qo'llab-quvvatlamaydi (Chrome/Edge ishlating)";
    return;
  }
  recognition = new SR();
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    isListening = true;
    $("btnMic").classList.add("listening");
    $("chatInput").placeholder = "Inglizcha gapiring... tinglayapman 🎙️";
  };
  recognition.onend = () => {
    isListening = false;
    $("btnMic").classList.remove("listening");
    $("chatInput").placeholder = "Inglizcha ayting/yozing (yoki /clean)...";
  };
  recognition.onresult = async (event) => {
    let interim = "";
    let finalText = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      if (res.isFinal) {
        finalText += res[0].transcript;
      } else {
        interim += res[0].transcript;
      }
    }
    if (interim) {
      $("chatInput").value = interim;
    }
    if (finalText.trim()) {
      $("chatInput").value = finalText.trim();
      await sendChat(finalText.trim());
      $("chatInput").value = "";
    }
  };
  recognition.onerror = () => {
    isListening = false;
    $("btnMic").classList.remove("listening");
  };
}

function openSettings() {
  const s = appState.settings;
  $("setUserName").value = s.userName || "";
  $("setCycleDays").value = s.cycleDays || 2;
  $("setNagInterval").value = s.nagIntervalMinutes || 10;
  $("setNagMode").value = s.nagMode || "relentless";
  $("setStrictness").value = s.tutorStrictness || "normal";
  $("setGeminiKey").value = s.hasGeminiKey ? "••••••••" : "";
  $("setWinToast").checked = Boolean(s.windowsToastEnabled);
  $("setSound").checked = Boolean(s.soundEnabled);
  $("setAutoSpeak").checked = Boolean(s.voiceAutoSpeak);
  $("settingsModal").classList.remove("hidden");
}

async function copyText(text, btn) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    const old = btn.textContent;
    btn.textContent = "Nusxalandi ✅";
    setTimeout(() => (btn.textContent = old), 1500);
  } catch {
    prompt("Havolani nusxalang:", text);
  }
}

async function refreshMobileModal() {
  try {
    const info = await (await fetch("/api/mobile/info")).json();
    const badge = $("mobTunnelBadge");
    if (info.publicUrl) {
      badge.textContent = "🟢 Tayyor (HTTPS)";
      badge.className = "status-tag passed";
      $("mobPublicUrl").value = info.publicUrl;
      $("mobPublicQr").src = info.qrPublicDataUrl || "";
      $("mobPublicQr").classList.toggle("hidden", !info.qrPublicDataUrl);
      $("mobPublicWait").classList.toggle("hidden", Boolean(info.qrPublicDataUrl));
    } else {
      badge.textContent = info.enabled ? "🟡 Ulanmoqda..." : "⚪ O'chirilgan";
      badge.className = "status-tag";
      $("mobPublicUrl").value = info.enabled
        ? info.lastError || "HTTPS tunnel ulanmoqda..."
        : "Tunnel o'chirilgan";
      $("mobPublicQr").classList.add("hidden");
      $("mobPublicWait").classList.remove("hidden");
      $("mobPublicWait").textContent = info.enabled
        ? "HTTPS tunnel tayyorlanmoqda..."
        : "Tunnel o'chirilgan — yoqish uchun pastdagi tugmani bosing";
    }

    const hasAlt = Boolean(info.cloudflareUrl && info.cloudflareUrl !== info.publicUrl);
    $("mobAltRow").classList.toggle("hidden", !hasAlt);
    if (hasAlt) $("mobCfUrl").value = info.cloudflareUrl;

    const isCloud = Boolean(info.isCloudHosted);
    $("btnRestartTunnel").classList.toggle("hidden", isCloud);
    $("btnToggleTunnel").classList.toggle("hidden", isCloud);

    $("btnToggleTunnel").textContent = info.enabled ? "⏹️ O'chirish" : "▶️ Yoqish";
    $("mobLanUrl").value = isCloud
      ? "Bulutli rejim (Wi-Fi talab qilinmaydi)"
      : info.primaryLanUrl || "Wi-Fi IP topilmadi";
    if (info.qrLanDataUrl) {
      $("mobLanQr").src = info.qrLanDataUrl;
      $("mobLanQr").classList.remove("hidden");
      $("mobLanWait").classList.add("hidden");
    } else {
      $("mobLanQr").classList.add("hidden");
      $("mobLanWait").classList.remove("hidden");
    }
  } catch {
    // ignore fetch error
  }
}

async function openMobileModal() {
  $("mobileModal").classList.remove("hidden");
  await refreshMobileModal();
}

function bindEvents() {
  $("chatForm").onsubmit = async (e) => {
    e.preventDefault();
    const val = $("chatInput").value;
    if (!val.trim()) return;
    $("chatInput").value = "";
    await sendChat(val);
  };

  $("btnMic").onclick = () => {
    if (!recognition) {
      alert("Ovoz bilan gaplashish uchun Microsoft Edge yoki Google Chrome brauzeridan foydalaning.");
      return;
    }
    if (isListening) {
      recognition.stop();
    } else {
      recognition.lang = $("speechLang").value;
      recognition.start();
    }
  };

  document.querySelectorAll(".pill, .chip").forEach((el) => {
    el.onclick = () => sendChat(el.dataset.msg || "", el.dataset.action || null);
  });

  $("tabWords").onclick = () => {
    $("tabWords").classList.add("active");
    $("tabUnits").classList.remove("active");
    $("wordsView").classList.remove("hidden");
    $("unitsView").classList.add("hidden");
  };
  $("tabUnits").onclick = () => {
    $("tabUnits").classList.add("active");
    $("tabWords").classList.remove("active");
    $("unitsView").classList.remove("hidden");
    $("wordsView").classList.add("hidden");
  };
  $("toggleHideUz").onchange = renderWords;

  $("btnTestNotify").onclick = () => ensurePushNotifications(true);
  $("btnSnooze").onclick = async () => {
    const res = await postJson("/api/cycle/snooze", { minutes: 15 });
    if (res?.payload) {
      appState = res.payload;
      renderAll();
    }
  };

  $("btnSettings").onclick = openSettings;
  $("btnCloseSettings").onclick = () => $("settingsModal").classList.add("hidden");
  $("btnCancelSettings").onclick = () => $("settingsModal").classList.add("hidden");

  $("btnMobileAccess").onclick = openMobileModal;
  $("btnCloseMobile").onclick = () => $("mobileModal").classList.add("hidden");
  $("btnCopyPublic").onclick = () => copyText($("mobPublicUrl").value, $("btnCopyPublic"));
  $("btnCopyCf").onclick = () => copyText($("mobCfUrl").value, $("btnCopyCf"));
  $("btnCopyLan").onclick = () => copyText($("mobLanUrl").value, $("btnCopyLan"));
  $("btnRestartTunnel").onclick = async () => {
    await postJson("/api/mobile/tunnel", { enabled: true, restart: true });
    await refreshMobileModal();
  };
  $("btnToggleTunnel").onclick = async () => {
    const currentlyEnabled = $("btnToggleTunnel").textContent.includes("O'chirish");
    await postJson("/api/mobile/tunnel", { enabled: !currentlyEnabled });
    await refreshMobileModal();
  };

  $("unitSelect").onchange = (e) => selectUnit(e.target.value);

  const savedAuto = localStorage.getItem("essential_auto_listen") === "1";
  $("toggleAutoListen").checked = savedAuto;
  $("toggleAutoListen").onchange = () => {
    localStorage.setItem("essential_auto_listen", $("toggleAutoListen").checked ? "1" : "0");
  };

  $("btnVoiceLoop").onclick = async () => {
    $("toggleAutoListen").checked = true;
    localStorage.setItem("essential_auto_listen", "1");
    $("speechLang").value = "en-US";
    if (!appState?.quizSession?.pendingWord) {
      await sendChat("Imtihon", "recite");
      return;
    }
    const lastAi = [...(appState?.chatHistory || [])].reverse().find((m) => m.role === "ai");
    const uzText = lastAi?.speakUz || lastAi?.text || "Boshladik";
    speakText(uzText, "uz-UZ", () => {
      if (recognition && !isListening) {
        try {
          recognition.lang = "en-US";
          recognition.start();
        } catch {}
      }
    });
  };

  $("workspace").classList.add("mob-ai");
  $("mobShowAi").onclick = () => {
    $("mobShowAi").classList.add("active");
    $("mobShowDeck").classList.remove("active");
    $("mobShowUnits").classList.remove("active");
    $("workspace").classList.add("mob-ai");
    $("workspace").classList.remove("mob-deck");
  };
  $("mobShowDeck").onclick = () => {
    $("mobShowDeck").classList.add("active");
    $("mobShowAi").classList.remove("active");
    $("mobShowUnits").classList.remove("active");
    $("workspace").classList.add("mob-deck");
    $("workspace").classList.remove("mob-ai");
    $("tabWords").click();
  };
  $("mobShowUnits").onclick = () => {
    $("mobShowUnits").classList.add("active");
    $("mobShowAi").classList.remove("active");
    $("mobShowDeck").classList.remove("active");
    $("workspace").classList.add("mob-deck");
    $("workspace").classList.remove("mob-ai");
    $("tabUnits").click();
  };

  $("settingsForm").onsubmit = async (e) => {
    e.preventDefault();
    const res = await postJson("/api/settings", {
      userName: $("setUserName").value,
      cycleDays: Number($("setCycleDays").value),
      nagIntervalMinutes: Number($("setNagInterval").value),
      nagMode: $("setNagMode").value,
      tutorStrictness: $("setStrictness").value,
      geminiApiKey: $("setGeminiKey").value,
      windowsToastEnabled: $("setWinToast").checked,
      soundEnabled: $("setSound").checked,
      voiceAutoSpeak: $("setAutoSpeak").checked,
    });
    if (res?.payload) {
      appState = res.payload;
      renderAll();
    }
    $("settingsModal").classList.add("hidden");
  };
}

function startCountdownLoop() {
  setInterval(() => {
    if (!appState?.summary) return;
    const targetMs = appState.summary.passed && appState.summary.nextCycleStartsAt
      ? new Date(appState.summary.nextCycleStartsAt).getTime() - Date.now()
      : new Date(appState.summary.dueAt).getTime() - Date.now();
    $("metricTimer").textContent = formatDuration(targetMs);
  }, 1000);
}

function connectSse() {
  if (appState?.isCloudHosted) {
    $("serverStatus").innerHTML = `<span class="dot live"></span><span>Bulutda doimiy ishlamoqda (24/7) · 600 so'z</span>`;
    let lastNagCount = appState?.summary?.nagCount || 0;
    setInterval(async () => {
      try {
        const res = await fetch("/api/state");
        if (!res.ok) return;
        const next = await res.json();
        const nextNag = next?.summary?.nagCount || 0;
        appState = next;
        renderAll();
        if (nextNag > lastNagCount && !next.summary.passed) {
          showClientNotification({
            title: `Essential AI: ${next.summary.remainingWords} ta so'z qoldi!`,
            body: `${next.summary.unit}-Unit (${next.summary.passedCount}/20): Aytib bermaguningizcha tinch qo'ymayman!`,
          });
        }
        lastNagCount = nextNag;
      } catch {}
    }, 20000);
    return;
  }

  const es = new EventSource("/api/events");
  es.addEventListener("state", (ev) => {
    try {
      appState = JSON.parse(ev.data);
      renderAll();
    } catch {}
  });
  es.addEventListener("nag", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      showClientNotification(payload);
    } catch {}
  });
  es.onerror = () => {
    $("serverStatus").innerHTML = `<span class="dot" style="background:#f59e0b"></span><span>Qayta ulanmoqda...</span>`;
  };
  es.addEventListener("connected", () => {
    $("serverStatus").innerHTML = `<span class="dot live"></span><span>Doimiy ishlamoqda · 600 so'z (Book 1)</span>`;
  });
}

async function init() {
  if ("serviceWorker" in navigator) {
    try {
      swReg = await navigator.serviceWorker.register("/sw.js");
    } catch (err) {
      console.warn("SW registration warning:", err);
    }
  }
  try {
    const res = await fetch("/api/state");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    appState = await res.json();
    renderAll();
    setupSpeechRecognition();
    bindEvents();
    startCountdownLoop();
    connectSse();
    ensurePushNotifications(false, false);
  } catch (err) {
    $("serverStatus").innerHTML = `<span class="dot" style="background:#ef4444"></span><span>Serverga ulanib bo'lmadi (${err.message})</span>`;
  }
}

init();
