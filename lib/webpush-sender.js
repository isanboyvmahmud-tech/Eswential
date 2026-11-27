import webpush from "web-push";

export function setupWebPush(vapidKeys) {
  webpush.setVapidDetails(
    "mailto:essential-ai@localhost.local",
    vapidKeys.publicKey,
    vapidKeys.privateKey
  );
}

export function buildNagPayload(state, summary, reason = "scheduled") {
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

  return {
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
}

export async function sendWebPushToSubscriptions(state, payload) {
  let webPushSent = 0;
  if (!Array.isArray(state.subscriptions) || state.subscriptions.length === 0) {
    return webPushSent;
  }
  setupWebPush(state.vapidKeys);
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
  return webPushSent;
}
