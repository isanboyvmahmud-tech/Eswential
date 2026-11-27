import { spawn } from "node:child_process";
import webpush from "web-push";

const sseClients = new Set();

export function setupWebPush(vapidKeys) {
  webpush.setVapidDetails(
    "mailto:essential-ai@localhost.local",
    vapidKeys.publicKey,
    vapidKeys.privateKey
  );
}

export function addSseClient(res) {
  sseClients.add(res);
  res.on("close", () => sseClients.delete(res));
}

export function broadcastSse(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

export function sendWindowsToast(title, body) {
  if (process.platform !== "win32") return Promise.resolve(false);

  const safeTitle = String(title).replace(/[<>&]/g, " ");
  const safeBody = String(body).replace(/[<>&]/g, " ");
  const psScript = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml(@"
<toast duration="long">
  <visual>
    <binding template="ToastText02">
      <text id="1">${safeTitle}</text>
      <text id="2">${safeBody}</text>
    </binding>
  </visual>
  <audio src="ms-winsoundevent:Notification.Reminder" loop="false"/>
</toast>
"@)
$appId = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe"
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
$toast = New-Object Windows.UI.Notifications.ToastNotification $xml
$notifier.Show($toast)
`;

  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  return new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
      { windowsHide: true, stdio: "ignore" }
    );
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

export async function dispatchNagNotification(state, summary, saveState, reason = "scheduled") {
  const unitLabel = `${summary.unit}-Unit (${summary.titleUz})`;
  const remaining = summary.remainingWords;
  const nagNumber = (state.cycle.nagCount || 0) + 1;

  const urgencyPrefix = summary.isOverdue
    ? "MUDDAT TUGADI! "
    : nagNumber >= 3
      ? "HALI HAM TOPSHIRMADINGIZ! "
      : "";

  const title = `${urgencyPrefix}Essential AI: ${remaining} ta so'z qoldi!`;
  const body = `${unitLabel}: ${summary.passedCount}/20 topshirildi. Aytib bermaguningizcha tinch qo'ymayman! (#${nagNumber})`;

  const payload = {
    type: "nag",
    reason,
    nagNumber,
    title,
    body,
    unit: summary.unit,
    passedCount: summary.passedCount,
    remainingWords: remaining,
    isOverdue: summary.isOverdue,
    url: "/",
    timestamp: new Date().toISOString(),
  };

  // 1. Live SSE push to any connected open page/PWA
  broadcastSse("nag", payload);

  // 2. Standard Web Push (VAPID) to registered Service Workers
  let webPushSent = 0;
  if (Array.isArray(state.subscriptions) && state.subscriptions.length > 0) {
    const alive = [];
    for (const sub of state.subscriptions) {
      try {
        await webpush.sendNotification(sub, JSON.stringify(payload));
        alive.push(sub);
        webPushSent += 1;
      } catch (err) {
        if (err?.statusCode !== 404 && err?.statusCode !== 410) {
          alive.push(sub);
        }
      }
    }
    state.subscriptions = alive;
  }

  // 3. Native Windows 10/11 Desktop Toast Notification (works even if browser is closed)
  let windowsToastSent = false;
  if (state.settings.windowsToastEnabled) {
    windowsToastSent = await sendWindowsToast(title, body);
  }

  state.cycle.nagCount = nagNumber;
  state.cycle.lastNaggedAt = payload.timestamp;
  saveState(state);

  return {
    ...payload,
    channels: {
      sseClients: sseClients.size,
      webPushSent,
      windowsToastSent,
    },
  };
}
