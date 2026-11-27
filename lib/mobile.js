import { spawn } from "node:child_process";
import os from "node:os";
import QRCode from "qrcode";

let cfTunnel = null;
let cfRestartTimer = null;
let lhrProcess = null;
let lhrRestartTimer = null;

let wantEnabled = false;
let currentPort = 3737;
let statusUpdateCb = null;

const tunnelState = {
  enabled: true,
  status: "idle", // "idle" | "connecting" | "online" | "error"
  publicUrl: null, // primary active HTTPS URL (prefers lhr.life or cloudflare)
  cloudflareUrl: null,
  lhrUrl: null,
  lastError: null,
  connectedAt: null,
};

export function getLanUrls(port = 3737) {
  const ifaces = os.networkInterfaces();
  const urls = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      if (addr.address.startsWith("169.254.")) continue;
      const isVirtual = /vethernet|vmware|virtualbox|docker|wsl|hyper-v|loopback/i.test(name);
      urls.push({
        interfaceName: name,
        ip: addr.address,
        url: `http://${addr.address}:${port}`,
        priority: isVirtual ? 1 : 0,
      });
    }
  }
  urls.sort((a, b) => a.priority - b.priority);
  return urls;
}

function syncCombinedStatus() {
  tunnelState.publicUrl = tunnelState.lhrUrl || tunnelState.cloudflareUrl || null;
  if (tunnelState.publicUrl) {
    tunnelState.status = "online";
    if (!tunnelState.connectedAt) {
      tunnelState.connectedAt = new Date().toISOString();
    }
  } else if (wantEnabled) {
    tunnelState.status = "connecting";
  } else {
    tunnelState.status = "idle";
  }
  if (typeof statusUpdateCb === "function") {
    statusUpdateCb(getTunnelStatus());
  }
}

export function getTunnelStatus() {
  return { ...tunnelState };
}

async function startCloudflareTunnel(port) {
  if (cfTunnel || !wantEnabled) return;
  if (cfRestartTimer) {
    clearTimeout(cfRestartTimer);
    cfRestartTimer = null;
  }

  try {
    const { Tunnel } = await import("cloudflared");
    if (!wantEnabled) return;
    const t = Tunnel.quick(`http://127.0.0.1:${port}`);
    cfTunnel = t;

    t.on("url", (url) => {
      tunnelState.cloudflareUrl = url;
      tunnelState.lastError = null;
      console.log(`Cloudflare HTTPS havola: ${url}`);
      syncCombinedStatus();
    });

    t.on("error", (err) => {
      tunnelState.lastError = err?.message || "Cloudflare xatosi";
      syncCombinedStatus();
    });

    t.on("exit", () => {
      if (cfTunnel === t) cfTunnel = null;
      tunnelState.cloudflareUrl = null;
      syncCombinedStatus();
      if (wantEnabled) {
        cfRestartTimer = setTimeout(() => startCloudflareTunnel(currentPort), 6000);
        cfRestartTimer.unref?.();
      }
    });
  } catch (err) {
    tunnelState.lastError = err?.message || "cloudflared xatosi";
    cfTunnel = null;
    syncCombinedStatus();
  }
}

function startLocalhostRunTunnel(port) {
  if (lhrProcess || !wantEnabled) return;
  if (lhrRestartTimer) {
    clearTimeout(lhrRestartTimer);
    lhrRestartTimer = null;
  }

  try {
    const nullFile = process.platform === "win32" ? "NUL" : "/dev/null";
    const child = spawn(
      "ssh",
      [
        "-T",
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        `UserKnownHostsFile=${nullFile}`,
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "ExitOnForwardFailure=yes",
        "-R",
        `80:127.0.0.1:${port}`,
        "nokey@localhost.run",
        "--",
        "--output",
        "json",
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      }
    );
    lhrProcess = child;

    let buf = "";
    const handleOutput = (chunk) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let foundUrl = null;
        if (trimmed.startsWith("{")) {
          try {
            const evt = JSON.parse(trimmed);
            if (evt?.data?.address) {
              foundUrl = `https://${evt.data.address}`;
            }
          } catch {}
        }
        if (!foundUrl) {
          const match =
            trimmed.match(/tunneled with tls termination,\s*(https:\/\/[^\s]+)/i) ||
            trimmed.match(/https:\/\/[a-z0-9-]+(?:\.app)?\.lhr\.life\b/i);
          foundUrl = match ? (match[1] || match[0]) : null;
        }
        if (foundUrl && foundUrl !== tunnelState.lhrUrl) {
          tunnelState.lhrUrl = foundUrl;
          tunnelState.lastError = null;
          console.log(`Telefon uchun asosiy HTTPS havola (localhost.run): ${foundUrl}`);
          syncCombinedStatus();
        }
      }
    };

    child.stdout?.on("data", handleOutput);
    child.stderr?.on("data", handleOutput);

    child.on("error", (err) => {
      if (!tunnelState.publicUrl) {
        tunnelState.lastError = err?.message || "SSH tunnel xatosi";
      }
      syncCombinedStatus();
    });

    child.on("exit", () => {
      if (lhrProcess === child) lhrProcess = null;
      tunnelState.lhrUrl = null;
      syncCombinedStatus();
      if (wantEnabled) {
        lhrRestartTimer = setTimeout(() => startLocalhostRunTunnel(currentPort), 5000);
        lhrRestartTimer.unref?.();
      }
    });
  } catch (err) {
    lhrProcess = null;
    tunnelState.lastError = err?.message || "SSH tunnel ishga tushmadi";
    syncCombinedStatus();
  }
}

export function startTunnel(port = 3737, onUpdate = null) {
  currentPort = port;
  if (onUpdate) statusUpdateCb = onUpdate;

  if (process.env.DISABLE_TUNNEL === "1" || process.env.RENDER) {
    tunnelState.enabled = false;
    tunnelState.status = "idle";
    return;
  }

  wantEnabled = true;
  tunnelState.enabled = true;
  tunnelState.lastError = null;
  syncCombinedStatus();

  startLocalhostRunTunnel(port);
  startCloudflareTunnel(port);
}

export function stopTunnel() {
  wantEnabled = false;
  tunnelState.enabled = false;
  for (const timer of [cfRestartTimer, lhrRestartTimer]) {
    if (timer) clearTimeout(timer);
  }
  cfRestartTimer = null;
  lhrRestartTimer = null;

  if (cfTunnel) {
    try {
      cfTunnel.stop();
    } catch {}
    cfTunnel = null;
  }
  if (lhrProcess) {
    try {
      lhrProcess.kill();
    } catch {}
    lhrProcess = null;
  }

  tunnelState.cloudflareUrl = null;
  tunnelState.lhrUrl = null;
  tunnelState.publicUrl = null;
  tunnelState.connectedAt = null;
  syncCombinedStatus();
}

export async function getMobileAccessInfo(port = 3737) {
  const lanUrls = getLanUrls(port);
  const status = getTunnelStatus();
  const primaryLan = lanUrls[0]?.url || null;

  const qrOpts = {
    width: 240,
    margin: 2,
    color: { dark: "#0f172a", light: "#ffffff" },
  };

  const [qrPublicDataUrl, qrCloudflareDataUrl, qrLanDataUrl] = await Promise.all([
    status.publicUrl ? QRCode.toDataURL(status.publicUrl, qrOpts).catch(() => null) : Promise.resolve(null),
    status.cloudflareUrl && status.cloudflareUrl !== status.publicUrl
      ? QRCode.toDataURL(status.cloudflareUrl, qrOpts).catch(() => null)
      : Promise.resolve(null),
    primaryLan ? QRCode.toDataURL(primaryLan, qrOpts).catch(() => null) : Promise.resolve(null),
  ]);

  return {
    ...status,
    lanUrls,
    primaryLanUrl: primaryLan,
    qrPublicDataUrl,
    qrCloudflareDataUrl,
    qrLanDataUrl,
  };
}
