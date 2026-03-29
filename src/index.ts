#!/usr/bin/env node
/**
 * WeChat iLink External Channel Plugin for NullClaw
 *
 * This is a JSON-RPC over stdio adapter that wraps wechat-ilink-client
 * to provide WeChat personal/business account integration via the
 * WeChat iLink protocol (QR code login).
 *
 * Protocol: External Channel Protocol v2 (line-delimited JSON-RPC over stdio)
 *
 * Changelog:
 * - v0.2.0: Async authentication flow - start returns immediately, health reports auth state
 */

import { WeChatClient, normalizeAccountId, MessageType, MessageItemType, type WeixinMessage, type MessageItem, type LoginResult } from "wechat-ilink-client";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as readline from "node:readline";

// ═══════════════════════════════════════════════════════════════════════════
// Protocol Types
// ═══════════════════════════════════════════════════════════════════════════

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: {
    code: number;
    message: string;
  };
}

interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

interface RuntimeConfig {
  name: string;
  account_id: string;
  state_dir?: string;
}

interface PluginConfig {
  // QR login options
  timeout_ms?: number;
  bot_type?: string;
  max_refreshes?: number;
  // Client options
  base_url?: string;
  cdn_base_url?: string;
  // Saved credentials (for resume)
  token?: string;
  account_id?: string;
  // Allowlist
  allow_from?: string[];
}

interface InboundMessage {
  sender_id: string;
  chat_id: string;
  text: string;
  session_key?: string;
  media?: string[];
  metadata?: Record<string, unknown>;
}

// ═══════════════════════════════════════════════════════════════════════════
// Plugin State Management
// ═══════════════════════════════════════════════════════════════════════════

enum PluginState {
  INITIALIZING = "initializing",    // 初始化中
  AWAITING_QR = "awaiting_qr",      // 等待 QR 扫码
  QR_SCANNED = "qr_scanned",        // 已扫码，等待确认
  CONNECTING = "connecting",        // 连接中
  CONNECTED = "connected",          // 已连接
  LOGGED_IN = "logged_in",          // 已登录
  SESSION_EXPIRED = "session_expired", // 会话过期
  ERROR = "error",                  // 错误状态
}

interface ConnectionState {
  initialized: boolean;   // 插件是否已完成初始化
  connected: boolean;     // 是否已连接到微信服务器
  loggedIn: boolean;      // 是否已完成登录认证
  healthy: boolean;       // 运行时是否健康（无异常）
  error: string | null;   // 错误信息
}

// ═══════════════════════════════════════════════════════════════════════════
// State
// ═══════════════════════════════════════════════════════════════════════════

let client: WeChatClient | null = null;
let runtimeConfig: RuntimeConfig | null = null;
let pluginConfig: PluginConfig = {};
let pluginState: PluginState = PluginState.INITIALIZING;
let connectionState: ConnectionState = {
  initialized: false,
  connected: false,
  loggedIn: false,
  healthy: true,
  error: null,
};
let messageIdCounter = 0;

// Map to track context tokens per user
const contextTokens = new Map<string, string>();

// ═══════════════════════════════════════════════════════════════════════════
// File System Helpers
// ═══════════════════════════════════════════════════════════════════════════

function getStateDir(): string {
  if (runtimeConfig?.state_dir && runtimeConfig.state_dir !== ".") {
    return runtimeConfig.state_dir;
  }
  const home = os.homedir();
  return path.join(home, ".nullclaw", "wechat-ilink", runtimeConfig?.account_id ?? "default");
}

function credentialsPath(): string {
  return path.join(getStateDir(), "credentials.json");
}

function syncBufPath(): string {
  return path.join(getStateDir(), "sync-buf.json");
}

function qrCodePath(): string {
  return path.join(getStateDir(), "qrcode.txt");
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

interface SavedCredentials {
  accountId: string;
  token: string;
  baseUrl?: string;
  userId?: string;
}

function loadCredentials(): SavedCredentials | null {
  try {
    const raw = fs.readFileSync(credentialsPath(), "utf-8");
    return JSON.parse(raw) as SavedCredentials;
  } catch {
    return null;
  }
}

function saveCredentials(creds: SavedCredentials): void {
  const dir = getStateDir();
  ensureDir(dir);
  const filePath = credentialsPath();
  fs.writeFileSync(filePath, JSON.stringify(creds, null, 2), "utf-8");
  try { fs.chmodSync(filePath, 0o600); } catch { /* best-effort */ }
}

function loadSyncBuf(): string | undefined {
  try {
    const raw = fs.readFileSync(syncBufPath(), "utf-8");
    const data = JSON.parse(raw) as { buf?: string };
    return data.buf;
  } catch {
    return undefined;
  }
}

function saveSyncBuf(buf: string): void {
  const dir = getStateDir();
  ensureDir(dir);
  fs.writeFileSync(syncBufPath(), JSON.stringify({ buf }), "utf-8");
}

function saveQRCode(url: string): void {
  const dir = getStateDir();
  ensureDir(dir);
  fs.writeFileSync(qrCodePath(), url, "utf-8");
}

// ═══════════════════════════════════════════════════════════════════════════
// JSON-RPC Helpers
// ═══════════════════════════════════════════════════════════════════════════

function sendResponse(id: number, result: unknown): void {
  const response: JsonRpcResponse = { jsonrpc: "2.0", id, result };
  console.log(JSON.stringify(response));
}

function sendError(id: number, code: number, message: string): void {
  const response: JsonRpcResponse = { jsonrpc: "2.0", id, error: { code, message } };
  console.log(JSON.stringify(response));
}

function sendNotification(method: string, params: unknown): void {
  const notification: JsonRpcNotification = { jsonrpc: "2.0", method, params };
  console.log(JSON.stringify(notification));
}

// ═══════════════════════════════════════════════════════════════════════════
// Error Handling Helpers
// ═══════════════════════════════════════════════════════════════════════════

function setErrorState(error: Error | string): void {
  pluginState = PluginState.ERROR;
  connectionState.healthy = false;
  connectionState.error = error instanceof Error ? error.message : error;
  
  sendNotification("auth_status", {
    stage: "error",
    error: connectionState.error,
    timestamp: Date.now(),
  });
}

function clearErrorState(): void {
  connectionState.healthy = true;
  connectionState.error = null;
}

// ═══════════════════════════════════════════════════════════════════════════
// Message Helpers
// ═══════════════════════════════════════════════════════════════════════════

function generateMessageId(): string {
  messageIdCounter++;
  return `msg-${Date.now()}-${messageIdCounter}`;
}

function extractTextFromMessage(msg: WeixinMessage): string {
  if (!msg.item_list || msg.item_list.length === 0) return "";

  for (const item of msg.item_list) {
    if (item.type === MessageItemType.TEXT && item.text_item?.text != null) {
      return String(item.text_item.text);
    }
    // Voice-to-text
    if (item.type === MessageItemType.VOICE && item.voice_item?.text) {
      return item.voice_item.text;
    }
  }
  return "";
}

function describeMediaItem(item: MessageItem): string | null {
  switch (item.type) {
    case MessageItemType.IMAGE:
      return `image:${item.image_item?.mid_size ?? "unknown"}`;
    case MessageItemType.VOICE:
      return `voice:${item.voice_item?.playtime ?? "unknown"}ms`;
    case MessageItemType.FILE:
      return `file:${item.file_item?.file_name ?? "unknown"}:${item.file_item?.len ?? 0}`;
    case MessageItemType.VIDEO:
      return `video:${item.video_item?.play_length ?? "unknown"}s`;
    default:
      return null;
  }
}

function isAllowedSender(senderId: string): boolean {
  if (!pluginConfig.allow_from || pluginConfig.allow_from.length === 0) {
    return true; // No allowlist = allow all
  }
  if (pluginConfig.allow_from.includes("*")) {
    return true;
  }
  return pluginConfig.allow_from.includes(senderId);
}

// ═══════════════════════════════════════════════════════════════════════════
// Authentication Flow
// ═══════════════════════════════════════════════════════════════════════════

async function startAuthenticationFlow(): Promise<void> {
  console.error("Starting authentication flow...");
  
  // Try to resume from saved credentials
  let creds = loadCredentials();
  
  if (!creds && pluginConfig.token && pluginConfig.account_id) {
    creds = {
      accountId: pluginConfig.account_id,
      token: pluginConfig.token,
    };
  }

  if (creds) {
    // Resume session
    pluginState = PluginState.CONNECTING;
    await resumeSession(creds);
  } else {
    // New login required
    pluginState = PluginState.AWAITING_QR;
    await performNewLogin();
  }
}

async function resumeSession(creds: SavedCredentials): Promise<void> {
  console.error(`Attempting to resume session for account: ${creds.accountId}`);

  try {
    client = new WeChatClient({
      accountId: creds.accountId,
      token: creds.token,
      baseUrl: creds.baseUrl ?? pluginConfig.base_url,
    });

    // Note: We assume the session is valid if we can create the client
    // The actual validation happens when we try to receive messages
    pluginState = PluginState.LOGGED_IN;
    connectionState.connected = true;
    connectionState.loggedIn = true;
    clearErrorState();

    console.error(`Resumed WeChat session for account: ${creds.accountId}`);

    sendNotification("auth_status", {
      stage: "logged_in",
      account_id: creds.accountId,
      resumed: true,
      message: "Session resumed successfully"
    });

    startMessageLoop();

  } catch (err) {
    // Resume failed, need new login
    console.error("Session resume failed, starting new login:", err);
    pluginState = PluginState.AWAITING_QR;
    await performNewLogin();
  }
}

async function performNewLogin(): Promise<void> {
  const tempClient = new WeChatClient({
    baseUrl: pluginConfig.base_url,
  });

  try {
    const result = await tempClient.login({
      timeoutMs: pluginConfig.timeout_ms ?? 480_000,
      botType: pluginConfig.bot_type ?? "3",
      maxRefreshes: pluginConfig.max_refreshes ?? 3,

      onQRCode(url: string) {
        saveQRCode(url);
        pluginState = PluginState.AWAITING_QR;

        // Send notification to host
        sendNotification("auth_status", {
          stage: "awaiting_qr",
          qr_url: url,
          qr_path: qrCodePath(),
          message: "Please scan QR code with WeChat"
        });

        console.error("\n╔════════════════════════════════════════════════════════════╗");
        console.error("║          WeChat QR Code Login Required                     ║");
        console.error("╠════════════════════════════════════════════════════════════╣");
        console.error("║ Scan the QR code with WeChat to login                      ║");
        console.error("╚════════════════════════════════════════════════════════════╝");
        console.error(`\nQR Code URL: ${url}\n`);
        console.error(`(QR code also saved to: ${qrCodePath()})\n`);
      },

      onStatus(status: string) {
        switch (status) {
          case "scaned":
            pluginState = PluginState.QR_SCANNED;
            sendNotification("auth_status", {
              stage: "qr_scanned",
              message: "QR code scanned, confirm on your phone..."
            });
            console.error("QR code scanned! Confirm on your phone...");
            break;
          case "expired":
            sendNotification("auth_status", {
              stage: "qr_expired",
              message: "QR code expired, generating new one..."
            });
            console.error("QR code expired, refreshing...");
            break;
          case "confirmed":
            sendNotification("auth_status", {
              stage: "confirmed",
              message: "Login confirmed!"
            });
            console.error("Login confirmed!");
            break;
        }
      },
    });

    if (!result.connected || !result.botToken || !result.accountId) {
      throw new Error(`Login failed: ${result.message ?? "Unknown error"}`);
    }

    // Save credentials for future resume
    const normalizedId = normalizeAccountId(result.accountId);
    saveCredentials({
      accountId: normalizedId,
      token: result.botToken,
      baseUrl: result.baseUrl,
      userId: result.userId,
    });

    // Create the actual client
    client = new WeChatClient({
      accountId: normalizedId,
      token: result.botToken,
      baseUrl: result.baseUrl ?? pluginConfig.base_url,
    });

    pluginState = PluginState.LOGGED_IN;
    connectionState.connected = true;
    connectionState.loggedIn = true;
    clearErrorState();

    sendNotification("auth_status", {
      stage: "logged_in",
      account_id: normalizedId,
      message: "Successfully logged in"
    });

    console.error(`Logged in as ${normalizedId}`);

    startMessageLoop();

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    setErrorState(message);
    throw err;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Client Lifecycle
// ═══════════════════════════════════════════════════════════════════════════

function startMessageLoop(): void {
  if (!client) {
    console.error("Cannot start message loop: client is null");
    return;
  }

  // Set up message handler
  client.on("message", async (msg: WeixinMessage) => {
    if (!client) return;

    // Only handle user messages
    if (msg.message_type !== MessageType.USER) return;

    const senderId = msg.from_user_id;
    if (!senderId) return;

    // Check allowlist
    if (!isAllowedSender(senderId)) {
      console.error(`Message from ${senderId} rejected (not in allowlist)`);
      return;
    }

    // Cache context token for replies
    if (msg.context_token) {
      contextTokens.set(senderId, msg.context_token);
    }

    const text = extractTextFromMessage(msg);
    const media: string[] = [];

    // Extract media info
    if (msg.item_list) {
      for (const item of msg.item_list) {
        const mediaDesc = describeMediaItem(item);
        if (mediaDesc) {
          media.push(mediaDesc);
        }
      }
    }

    const inboundMessage: InboundMessage = {
      sender_id: senderId,
      chat_id: senderId, // WeChat iLink uses user ID as chat ID for DMs
      text: text,
      session_key: `${runtimeConfig?.name}:${runtimeConfig?.account_id}:dm:${senderId}`,
      media: media.length > 0 ? media : undefined,
      metadata: {
        peer_kind: "dm",
        peer_id: senderId,
        account_id: runtimeConfig?.account_id ?? "default",
      },
    };

    sendNotification("inbound_message", { message: inboundMessage });
  });

  client.on("error", (err: Error) => {
    console.error(`WeChat client error: ${err.message}`);
    // Don't set error state for transient errors
    // Only set if it's a fatal error
  });

  client.on("sessionExpired", () => {
    console.error("WeChat session expired!");

    pluginState = PluginState.SESSION_EXPIRED;
    connectionState.loggedIn = false;
    connectionState.connected = false;

    sendNotification("auth_status", {
      stage: "session_expired",
      message: "Session expired, re-authentication required"
    });

    // Note: We don't automatically re-authenticate
    // Host should decide whether to restart the channel
  });

  // Start long-poll loop
  client.start({
    loadSyncBuf,
    saveSyncBuf,
  }).catch((err: Error) => {
    console.error(`WeChat client start error: ${err.message}`);
    setErrorState(err);
  });
}

function stopClient(): void {
  if (client) {
    client.stop();
    client = null;
  }

  pluginState = PluginState.INITIALIZING;
  connectionState = {
    initialized: false,
    connected: false,
    loggedIn: false,
    healthy: true,
    error: null,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// JSON-RPC Method Handlers
// ═══════════════════════════════════════════════════════════════════════════

function handleGetManifest(id: number): void {
  sendResponse(id, {
    protocol_version: 2,
    capabilities: {
      health: true,
      streaming: false,
      send_rich: false,
      typing: true,
      edit: false,
      delete: false,
      reactions: false,
      read_receipts: false,
    },
  });
}

async function handleStart(id: number, params: unknown): Promise<void> {
  try {
    const p = params as { runtime?: RuntimeConfig; config?: PluginConfig };

    if (!p.runtime?.name || !p.runtime?.account_id) {
      sendError(id, -32602, "Invalid params: runtime.name and runtime.account_id required");
      return;
    }

    runtimeConfig = p.runtime;
    if (p.config) {
      pluginConfig = p.config;
    }

    // Initialize state
    pluginState = PluginState.INITIALIZING;
    connectionState.initialized = true;
    clearErrorState();

    // Start authentication flow in background (non-blocking)
    startAuthenticationFlow().catch((err) => {
      console.error("Authentication flow error:", err);
      setErrorState(err);
    });

    // Return immediately - don't wait for authentication
    sendResponse(id, {
      started: true,
      status: "initializing",
      message: "Plugin initialized, authentication in progress..."
    });

  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    setErrorState(message);
    sendError(id, -32000, `Start failed: ${message}`);
  }
}

function handleStop(id: number): void {
  stopClient();
  sendResponse(id, { stopped: true });
}

async function handleSend(id: number, params: unknown): Promise<void> {
  try {
    // Check if we're logged in
    if (!connectionState.loggedIn || !client) {
      sendError(id, -32000, "Not logged in");
      return;
    }

    const p = params as {
      runtime?: RuntimeConfig;
      message?: {
        target: string;
        text: string;
        stage?: string;
        media?: string[];
      };
    };

    if (!p.message?.target || p.message.text === undefined) {
      sendError(id, -32602, "Invalid params: message.target and message.text required");
      return;
    }

    const target = p.message.target;
    const text = p.message.text;

    // Get context token for this user
    const contextToken = contextTokens.get(target);
    if (!contextToken) {
      // Try to get a new context token
      try {
        const config = await client.getConfig(target);
        if (config.context_token) {
          contextTokens.set(target, config.context_token);
        }
      } catch {
        // Ignore error, will try sending anyway
      }
    }

    await client.sendText(target, text, contextToken);

    const messageId = generateMessageId();
    sendResponse(id, {
      accepted: true,
      message_id: messageId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendError(id, -32000, `Send failed: ${message}`);
  }
}

async function handleStartTyping(id: number, params: unknown): Promise<void> {
  try {
    if (!connectionState.loggedIn || !client) {
      sendError(id, -32000, "Not logged in");
      return;
    }

    const p = params as { recipient?: string };
    if (!p.recipient) {
      sendError(id, -32602, "Invalid params: recipient required");
      return;
    }

    const contextToken = contextTokens.get(p.recipient);
    const typingTicket = await client.getTypingTicket(p.recipient, contextToken);

    if (typingTicket) {
      await client.sendTyping(p.recipient, typingTicket, "typing");
    }

    sendResponse(id, { accepted: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendError(id, -32000, `Start typing failed: ${message}`);
  }
}

async function handleStopTyping(id: number, params: unknown): Promise<void> {
  try {
    if (!connectionState.loggedIn || !client) {
      sendError(id, -32000, "Not logged in");
      return;
    }

    const p = params as { recipient?: string };
    if (!p.recipient) {
      sendError(id, -32602, "Invalid params: recipient required");
      return;
    }

    const contextToken = contextTokens.get(p.recipient);
    const typingTicket = await client.getTypingTicket(p.recipient, contextToken);

    if (typingTicket) {
      await client.sendTyping(p.recipient, typingTicket, "cancel");
    }

    sendResponse(id, { accepted: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendError(id, -32000, `Stop typing failed: ${message}`);
  }
}

function handleHealth(id: number): void {
  // Build base response
  const result: Record<string, unknown> = {
    healthy: connectionState.healthy && pluginState !== PluginState.ERROR,
    connected: connectionState.connected,
    logged_in: connectionState.loggedIn,
    state: pluginState,
  };

  // Add auth info based on current state
  switch (pluginState) {
    case PluginState.AWAITING_QR:
      result.auth_info = {
        stage: "awaiting_qr",
        qr_path: qrCodePath(),
        message: "Waiting for QR code scan",
      };
      break;

    case PluginState.QR_SCANNED:
      result.auth_info = {
        stage: "qr_scanned",
        message: "QR code scanned, waiting for phone confirmation",
      };
      break;

    case PluginState.CONNECTING:
      result.auth_info = {
        stage: "connecting",
        message: "Connecting to WeChat servers...",
      };
      break;

    case PluginState.SESSION_EXPIRED:
      result.auth_info = {
        stage: "session_expired",
        message: "Session expired, re-authentication required",
      };
      break;

    case PluginState.ERROR:
      result.error = connectionState.error;
      break;

    case PluginState.LOGGED_IN:
      // No extra info needed - logged_in: true is sufficient
      break;

    case PluginState.INITIALIZING:
      result.auth_info = {
        stage: "initializing",
        message: "Plugin is initializing...",
      };
      break;
  }

  sendResponse(id, result);
}

// ═══════════════════════════════════════════════════════════════════════════
// Main Loop
// ═══════════════════════════════════════════════════════════════════════════

async function handleRequest(req: JsonRpcRequest): Promise<void> {
  switch (req.method) {
    case "get_manifest":
      handleGetManifest(req.id);
      break;
    case "start":
      await handleStart(req.id, req.params);
      break;
    case "stop":
      handleStop(req.id);
      break;
    case "send":
      await handleSend(req.id, req.params);
      break;
    case "health":
      handleHealth(req.id);
      break;
    case "start_typing":
      await handleStartTyping(req.id, req.params);
      break;
    case "stop_typing":
      await handleStopTyping(req.id, req.params);
      break;
    case "send_rich":
    case "edit_message":
    case "delete_message":
    case "set_reaction":
    case "mark_read":
      // Not supported
      sendError(req.id, -32601, "Method not supported");
      break;
    default:
      sendError(req.id, -32601, "Method not found");
  }
}

async function main(): Promise<void> {
  // Log startup info to stderr (stdout is for JSON-RPC)
  console.error("WeChat iLink External Channel Plugin for NullClaw");
  console.error("Protocol: External Channel Protocol v2");
  console.error("Version: 0.2.0 (Async Authentication)");
  console.error("Waiting for JSON-RPC requests on stdin...\n");

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;

      if (req.jsonrpc !== "2.0" || !req.method || typeof req.id !== "number") {
        console.error(`Invalid JSON-RPC request: ${trimmed}`);
        continue;
      }

      await handleRequest(req);
    } catch (err) {
      console.error(`Error handling request: ${err}`);
    }
  }

  // Cleanup on exit
  stopClient();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
