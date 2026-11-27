import { spawn } from "node:child_process";
import {
  buildNagPayload,
  sendWebPushToSubscriptions,
  setupWebPush,
} from "./webpush-sender.js";

const sseClients = new Set();

export { setupWebPush };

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
  const payload = buildNagPayload(state, summary, reason);

  // 1. Live SSE push to any connected open page/PWA
  broadcastSse("nag", payload);

  // 2. Standard Web Push (VAPID) to registered Service Workers
  const webPushSent = await sendWebPushToSubscriptions(state, payload);

  // 3. Native Windows 10/11 Desktop Toast Notification (works even if browser is closed)
  let windowsToastSent = false;
  if (state.settings.windowsToastEnabled) {
    windowsToastSent = await sendWindowsToast(payload.title, payload.body);
  }

  state.cycle.nagCount = payload.nagNumber;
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
