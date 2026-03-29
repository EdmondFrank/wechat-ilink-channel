#!/usr/bin/env node
/**
 * Status Monitor Script for WeChat iLink Channel
 * 
 * Usage:
 *   bun run status              # Show current status
 *   bun run status --json       # Output as JSON
 *   bun run status --watch      # Watch mode (refresh every 2s)
 *   bun run status --verbose    # Show detailed info
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { execSync } from "node:child_process";

// Parse arguments
const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const watchMode = args.includes("--watch");
const verboseMode = args.includes("--verbose");

// Colors
const colors = {
  reset: "\x1b[0m",
  bright: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

// State definitions
const stateInfo: Record<string, { icon: string; color: string; desc: string }> = {
  initializing: { icon: "⟳", color: colors.yellow, desc: "Initializing" },
  awaiting_qr: { icon: "□", color: colors.cyan, desc: "Waiting for QR scan" },
  qr_scanned: { icon: "◧", color: colors.blue, desc: "QR scanned, waiting for confirmation" },
  connecting: { icon: "⟳", color: colors.yellow, desc: "Connecting" },
  connected: { icon: "✓", color: colors.green, desc: "Connected" },
  logged_in: { icon: "✓", color: colors.green, desc: "Logged in" },
  session_expired: { icon: "✗", color: colors.red, desc: "Session expired" },
  error: { icon: "✗", color: colors.red, desc: "Error" },
  not_started: { icon: "○", color: colors.gray, desc: "Not started" },
  no_config: { icon: "⚠", color: colors.yellow, desc: "No config found" },
};

// Config types
interface TransportConfig {
  command: string;
  args: string[];
  timeout_ms?: number;
  env?: Record<string, string>;
}

interface ChannelConfig {
  runtime_name: string;
  transport: TransportConfig;
  config?: {
    timeout_ms?: number;
    bot_type?: string;
    max_refreshes?: number;
    base_url?: string;
    cdn_base_url?: string;
    token?: string;
    account_id?: string;
    allow_from?: string[];
  };
}

interface NullClawConfig {
  channels?: {
    external?: {
      accounts?: Record<string, ChannelConfig>;
    };
  };
}

function getConfigPath(): string {
  return path.join(os.homedir(), ".nullclaw", "config.json");
}

function loadNullClawConfig(): NullClawConfig | null {
  try {
    const configPath = getConfigPath();
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, "utf-8"));
    }
  } catch (err) {
    console.error("Error loading config:", err);
  }
  return null;
}

function findWeChatChannelConfig(config: NullClawConfig): { accountId: string; channelConfig: ChannelConfig } | null {
  const accounts = config?.channels?.external?.accounts;
  if (!accounts) return null;

  // Look for wechat-related accounts
  for (const [accountId, channelConfig] of Object.entries(accounts)) {
    const runtimeName = channelConfig.runtime_name?.toLowerCase() || "";
    if (runtimeName.includes("wechat") || runtimeName.includes("ilink")) {
      return { accountId, channelConfig };
    }
  }

  // If no wechat-specific account found, return the first external account
  const entries = Object.entries(accounts);
  if (entries.length > 0) {
    return { accountId: entries[0][0], channelConfig: entries[0][1] };
  }

  return null;
}

/**
 * Get the state directory path based on NullClaw's conventions
 * 
 * NullClaw stores external channel state at:
 * ~/.nullclaw/state/external/{runtime_name}/{account_id}/
 */
function getStateDir(runtimeName: string, accountId: string): string {
  const home = os.homedir();
  // NullClaw uses: ~/.nullclaw/state/external/{runtime_name}/{account_id}/
  return path.join(home, ".nullclaw", "state", "external", runtimeName, accountId);
}

function loadCredentials(stateDir: string): any {
  try {
    const credsPath = path.join(stateDir, "credentials.json");
    if (fs.existsSync(credsPath)) {
      return JSON.parse(fs.readFileSync(credsPath, "utf-8"));
    }
  } catch {
    // ignore
  }
  return null;
}

function loadQRCode(stateDir: string): string | null {
  try {
    const qrPath = path.join(stateDir, "qrcode.txt");
    if (fs.existsSync(qrPath)) {
      return fs.readFileSync(qrPath, "utf-8").trim();
    }
  } catch {
    // ignore
  }
  return null;
}

function loadSyncBuf(stateDir: string): any {
  try {
    const bufPath = path.join(stateDir, "sync-buf.json");
    if (fs.existsSync(bufPath)) {
      return JSON.parse(fs.readFileSync(bufPath, "utf-8"));
    }
  } catch {
    // ignore
  }
  return null;
}

function checkProcessRunning(channelConfig: ChannelConfig): boolean {
  try {
    const { command, args } = channelConfig.transport;
    const processName = args[0] || command;
    
    // Try to find the process using ps
    const result = execSync(`ps aux | grep -v grep | grep "${processName}" || true`, { encoding: "utf-8" });
    return result.trim().length > 0;
  } catch {
    return false;
  }
}

function detectState(stateDir: string): { state: string; details: any } {
  const credentials = loadCredentials(stateDir);
  const qrCode = loadQRCode(stateDir);
  const syncBuf = loadSyncBuf(stateDir);
  
  // Check if state directory exists
  const hasStateDir = fs.existsSync(stateDir);
  
  if (!hasStateDir) {
    return { 
      state: "not_started", 
      details: { reason: "State directory does not exist" } 
    };
  }
  
  // If we have credentials, we're logged in (or were)
  if (credentials) {
    // Check if sync-buf exists (indicates active session)
    if (syncBuf) {
      return { 
        state: "logged_in", 
        details: { 
          accountId: credentials.accountId,
          hasSyncBuf: true 
        } 
      };
    }
    // Credentials exist but no sync-buf (might be stale)
    return { 
      state: "session_expired", 
      details: { 
        accountId: credentials.accountId,
        reason: "Credentials exist but no active session" 
      } 
    };
  }
  
  // If we have QR code, we're waiting for scan
  if (qrCode) {
    return { 
      state: "awaiting_qr", 
      details: { hasQR: true } 
    };
  }
  
  // State directory exists but nothing else (just initialized)
  return { 
    state: "initializing", 
    details: { reason: "Waiting for authentication" } 
  };
}

function getStatus(): any {
  const config = loadNullClawConfig();
  const channelInfo = config ? findWeChatChannelConfig(config) : null;
  
  if (!channelInfo) {
    return {
      timestamp: new Date().toISOString(),
      plugin: {
        version: "0.2.0",
        state: "no_config",
        healthy: false,
        connected: false,
        logged_in: false,
        error: "No WeChat iLink channel configuration found",
      },
      config: {
        path: getConfigPath(),
        exists: fs.existsSync(getConfigPath()),
        loaded: !!config,
      },
      channel: null,
      files: null,
      auth: null,
      qr: null,
      details: { reason: "Configuration not found" },
    };
  }

  const { accountId, channelConfig } = channelInfo;
  // Use runtime_name from config for state directory path
  const runtimeName = channelConfig.runtime_name;
  const stateDir = getStateDir(runtimeName, accountId);
  const { state, details } = detectState(stateDir);
  const credentials = loadCredentials(stateDir);
  const qrCode = loadQRCode(stateDir);
  const syncBuf = loadSyncBuf(stateDir);
  const isRunning = checkProcessRunning(channelConfig);
  
  // Determine health based on state
  let healthy = state !== "error" && state !== "not_started" && state !== "no_config";
  let connected = state === "logged_in";
  let loggedIn = state === "logged_in";
  let error = null;
  
  if (state === "error") {
    error = details.reason || "Unknown error";
  }

  return {
    timestamp: new Date().toISOString(),
    account_id: accountId,
    plugin: {
      version: "0.2.0",
      state,
      healthy,
      connected,
      logged_in: loggedIn,
      is_running: isRunning,
      error,
    },
    config: {
      path: getConfigPath(),
      exists: true,
      loaded: true,
      channel: {
        account_id: accountId,
        runtime_name: channelConfig.runtime_name,
        transport: {
          command: channelConfig.transport.command,
          args: channelConfig.transport.args,
          timeout_ms: channelConfig.transport.timeout_ms,
        },
        plugin_config: channelConfig.config,
      },
    },
    files: {
      state_dir: stateDir,
      state_dir_exists: fs.existsSync(stateDir),
      has_credentials: !!credentials,
      has_qrcode: !!qrCode,
      has_syncbuf: !!syncBuf,
      credentials_path: path.join(stateDir, "credentials.json"),
      qrcode_path: path.join(stateDir, "qrcode.txt"),
      syncbuf_path: path.join(stateDir, "sync-buf.json"),
    },
    auth: credentials
      ? {
          account_id: credentials.accountId,
          has_token: !!credentials.token,
          base_url: credentials.baseUrl,
        }
      : null,
    qr: qrCode
      ? {
          url: qrCode,
          display: qrCode.length > 60 ? qrCode.substring(0, 60) + "..." : qrCode,
        }
      : null,
    details,
  };
}

function printStatus(status: any): void {
  const state = status.plugin.state;
  const info = stateInfo[state] || { icon: "?", color: colors.gray, desc: "Unknown" };

  console.clear();
  console.log(colors.bright + "WeChat iLink Channel Status" + colors.reset);
  console.log(colors.gray + "═".repeat(60) + colors.reset);
  console.log();

  // Main status
  console.log(
    "State:     " +
      info.color +
      info.icon +
      " " +
      info.desc +
      colors.reset
  );
  console.log(
    "Healthy:   " +
      (status.plugin.healthy
        ? colors.green + "✓ Yes" + colors.reset
        : colors.red + "✗ No" + colors.reset)
  );
  console.log(
    "Connected: " +
      (status.plugin.connected
        ? colors.green + "✓ Yes" + colors.reset
        : colors.yellow + "○ No" + colors.reset)
  );
  console.log(
    "Logged In: " +
      (status.plugin.logged_in
        ? colors.green + "✓ Yes" + colors.reset
        : colors.yellow + "○ No" + colors.reset)
  );
  console.log(
    "Running:   " +
      (status.plugin.is_running
        ? colors.green + "✓ Yes" + colors.reset
        : colors.yellow + "○ No" + colors.reset)
  );

  if (status.plugin.error) {
    console.log();
    console.log(colors.red + "Error: " + status.plugin.error + colors.reset);
  }

  // Config info
  if (status.config && status.config.channel) {
    console.log();
    console.log(colors.gray + "─".repeat(60) + colors.reset);
    console.log(colors.bright + "Configuration:" + colors.reset);
    console.log("  Account ID:   " + colors.cyan + status.config.channel.account_id + colors.reset);
    console.log("  Runtime Name: " + colors.cyan + status.config.channel.runtime_name + colors.reset);
    console.log("  Command:      " + colors.dim + status.config.channel.transport.command + colors.reset);
    console.log("  Args:         " + colors.dim + status.config.channel.transport.args.join(" ") + colors.reset);
    console.log("  Config Path:  " + colors.dim + status.config.path + colors.reset);
  }

  if (status.files) {
    console.log();
    console.log(colors.gray + "─".repeat(60) + colors.reset);
    console.log(colors.bright + "Files:" + colors.reset);
    console.log("  State dir:    " + colors.cyan + status.files.state_dir + colors.reset);
    console.log(
      "    Exists:     " +
        (status.files.state_dir_exists
          ? colors.green + "✓" + colors.reset
          : colors.red + "✗" + colors.reset)
    );
    console.log(
      "  Credentials:  " +
        (status.files.has_credentials
          ? colors.green + "✓ Present" + colors.reset
          : colors.yellow + "○ Not found" + colors.reset)
    );
    console.log(
      "  QR Code:      " +
        (status.files.has_qrcode
          ? colors.green + "✓ Present" + colors.reset
          : colors.yellow + "○ Not found" + colors.reset)
    );
    console.log(
      "  Sync Buffer:  " +
        (status.files.has_syncbuf
          ? colors.green + "✓ Present" + colors.reset
          : colors.yellow + "○ Not found" + colors.reset)
    );
  }

  // Auth info
  if (status.auth) {
    console.log();
    console.log(colors.gray + "─".repeat(60) + colors.reset);
    console.log(colors.bright + "Authentication:" + colors.reset);
    console.log("  Account ID: " + colors.cyan + status.auth.account_id + colors.reset);
    if (status.auth.base_url) {
      console.log("  Base URL:   " + colors.dim + status.auth.base_url + colors.reset);
    }
  }

  // QR code
  if (status.qr) {
    console.log();
    console.log(colors.gray + "─".repeat(60) + colors.reset);
    console.log(colors.bright + "QR Code:" + colors.reset);
    console.log("  " + colors.dim + status.qr.display + colors.reset);
    console.log();
    console.log(colors.yellow + "  Scan with WeChat to login" + colors.reset);
    if (status.files) {
      console.log(colors.dim + "  (Full URL saved to: " + status.files.qrcode_path + ")" + colors.reset);
    }
  }

  // State-specific guidance
  console.log();
  console.log(colors.gray + "─".repeat(60) + colors.reset);
  console.log(colors.bright + "Next Steps:" + colors.reset);
  
  switch (state) {
    case "no_config":
      console.log("  1. Run: bun run setup");
      console.log("  2. Or manually create: " + (status.config?.path || "~/.nullclaw/config.json"));
      break;
    case "not_started":
      if (status.config?.channel) {
        console.log("  1. Run: nullclaw channel start " + status.config.channel.runtime_name);
        console.log("  2. Or: " + status.config.channel.transport.command + " " + status.config.channel.transport.args.join(" "));
      } else {
        console.log("  1. Run: nullclaw channel start wechat_ilink");
      }
      break;
    case "initializing":
      console.log("  1. Wait for QR code to be generated");
      console.log("  2. Check again in a few seconds: bun run status");
      break;
    case "awaiting_qr":
      console.log("  1. Open WeChat on your phone");
      console.log("  2. Tap + → Scan");
      console.log("  3. Scan the QR code above");
      console.log("  4. Confirm login on your phone");
      break;
    case "qr_scanned":
      console.log("  1. Check your phone");
      console.log("  2. Confirm login in WeChat");
      break;
    case "logged_in":
      console.log("  ✓ Ready to send/receive messages");
      if (status.config?.channel) {
        console.log("  Tip: Use 'nullclaw channel status " + status.config.channel.runtime_name + "' to check health");
      }
      break;
    case "session_expired":
      if (status.files) {
        console.log("  1. Delete credentials: rm " + status.files.credentials_path);
      }
      if (status.config?.channel) {
        console.log("  2. Restart: nullclaw channel restart " + status.config.channel.runtime_name);
      } else {
        console.log("  2. Restart: nullclaw channel restart wechat_ilink");
      }
      break;
    case "error":
      console.log("  1. Check logs for details");
      console.log("  2. See docs/TROUBLESHOOTING.md");
      break;
  }

  // Verbose info
  if (verboseMode) {
    console.log();
    console.log(colors.gray + "─".repeat(60) + colors.reset);
    console.log(colors.bright + "Raw Status:" + colors.reset);
    console.log(colors.dim + JSON.stringify(status, null, 2) + colors.reset);
  }

  console.log();
  console.log(colors.gray + "═".repeat(60) + colors.reset);
  console.log(colors.dim + "Last updated: " + status.timestamp + colors.reset);

  if (watchMode) {
    console.log();
    console.log(colors.dim + "(Press Ctrl+C to exit watch mode)" + colors.reset);
  }
}

function printHelp(): void {
  console.log("Usage: bun run status [options]");
  console.log();
  console.log("Options:");
  console.log("  --json      Output as JSON");
  console.log("  --watch     Watch mode (refresh every 2s)");
  console.log("  --verbose   Show detailed information");
  console.log("  --help      Show this help");
  console.log();
  console.log("Examples:");
  console.log("  bun run status              # Show current status");
  console.log("  bun run status --json       # JSON output");
  console.log("  bun run status --watch      # Watch mode");
}

// Main
async function main(): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    return;
  }

  if (watchMode) {
    const refresh = () => {
      const status = getStatus();
      if (jsonMode) {
        console.clear();
        console.log(JSON.stringify(status, null, 2));
      } else {
        printStatus(status);
      }
    };

    refresh();
    setInterval(refresh, 2000);
  } else {
    const status = getStatus();
    if (jsonMode) {
      console.log(JSON.stringify(status, null, 2));
    } else {
      printStatus(status);
    }
  }
}

main().catch(console.error);
