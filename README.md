# wechat-ilink-channel

A NullClaw external channel plugin that bridges WeChat personal
accounts via the WeChat iLink protocol. Runs as a Node.js child process
communicating over line-delimited JSON-RPC on stdio.

**Version:** 0.2.0 (Async Authentication)

**Key characteristics:**

- **Async QR code login** — `start` returns immediately, authentication happens in background
- **Session resume** — credentials are persisted locally and reused on restart
- **Long-poll message loop** — inbound messages arrive via the iLink `getUpdates` long-poll API
- **Typing indicators** — advertises `capabilities.typing=true`
- **DM-only routing** — each sender's user ID is used as both `sender_id` and `chat_id`
- **Fine-grained health reporting** — `healthy`, `connected`, and `logged_in` reflect different states

---

## Prerequisites

1. **bun** is available in `$PATH` or use Node (**Node.js >= 20**)
2. **Build the plugin:**
   ```bash
   bun install    # or: npm install
   bun run build  # produces dist/index.mjs
   ```
3. **A WeChat account** capable of scanning QR codes (personal or business)

---

## Configuration

Add the following to your `~/.nullclaw/config.json` under `channels.external.accounts`:

### Minimal Config

```json
{
  "channels": {
    "external": {
      "accounts": {
        "wechat": {
          "runtime_name": "wechat_ilink",
          "transport": {
            "command": "node",
            "args": ["/absolute/path/to/wechat-ilink-channel/dist/index.mjs"],
            "timeout_ms": 10000
          },
          "config": {
            "allow_from": ["*"]
          }
        }
      }
    }
  }
}
```

### Full Config

```json
{
  "channels": {
    "external": {
      "accounts": {
        "wechat": {
          "runtime_name": "wechat_ilink",
          "transport": {
            "command": "node",
            "args": ["/absolute/path/to/wechat-ilink-channel/dist/index.mjs"],
            "timeout_ms": 10000
          },
          "config": {
            "timeout_ms": 480000,
            "bot_type": "3",
            "max_refreshes": 3,
            "base_url": "https://ilinkai.weixin.qq.com",
            "allow_from": ["*"],
            "account_id": ""
          }
        }
      }
    }
  }
}
```

### Config Field Reference

#### Transport Fields (NullClaw host)

| Field                  | Required | Description                                                                                                                    |
|------------------------|----------|--------------------------------------------------------------------------------------------------------------------------------|
| `runtime_name`         | Yes      | Runtime channel name for routing, bindings, and CLI. Must be unique across all channels.                                       |
| `transport.command`    | Yes      | Executable path. Use `node` when the built artifact is an `.mjs` file.                                                         |
| `transport.args`       | No       | Argument vector. Pass the absolute path to `dist/index.mjs`.                                                                   |
| `transport.timeout_ms` | No       | Host RPC timeout upper bound (ms). Default: `10000`. **Note:** Since v0.2.0, this no longer needs to be extended for QR login. |
| `transport.env`        | No       | Environment variables forwarded only to the plugin process.                                                                    |

#### Plugin Config Fields (`config` object)

| Field           | Type     | Default                                   | Description                                                                            |
|-----------------|----------|-------------------------------------------|----------------------------------------------------------------------------------------|
| `timeout_ms`    | number   | `480000`                                  | QR code login timeout in milliseconds (8 minutes).                                     |
| `bot_type`      | string   | `"3"`                                     | WeChat iLink bot type parameter.                                                       |
| `max_refreshes` | number   | `3`                                       | Maximum QR code refresh attempts on expiry before giving up.                           |
| `base_url`      | string   | `"https://ilinkai.weixin.qq.com"`         | WeChat iLink API base URL. Override only for custom endpoints.                         |
| `cdn_base_url`  | string   | `"https://novac2c.cdn.weixin.qq.com/c2c"` | CDN base URL for media operations.                                                     |
| `token`         | string   | _(empty)_                                 | Pre-saved bearer token for session resume. Normally auto-managed via credential files. |
| `account_id`    | string   | _(empty)_                                 | Pre-saved account ID for session resume. Normally auto-managed via credential files.   |
| `allow_from`    | string[] | _(empty)_                                 | Sender allowlist. `["*"]` allows all senders. Empty or absent means allow all.         |

---

## Capabilities

The plugin advertises the following manifest to the NullClaw host:

```json
{
  "protocol_version": 2,
  "capabilities": {
    "health": true,
    "streaming": false,
    "send_rich": false,
    "typing": true,
    "edit": false,
    "delete": false,
    "reactions": false,
    "read_receipts": false
  }
}
```

- **Health probes** are supported — the host can monitor authentication and connection state.
- **Typing indicators** are supported — `start_typing` / `stop_typing` RPCs are forwarded to the WeChat iLink API.
- **Streaming** is not supported — the host sends only `stage: "final"` messages.
- **Rich messages, edits, deletes, reactions, and read receipts** are not supported.

---

## Async Authentication Flow (v0.2.0+)

Starting from v0.2.0, the plugin uses an **asynchronous authentication flow**:

1. **`start` returns immediately** — The plugin initializes and starts authentication in the background.
2. **Authentication state is reported via `health`** — Query `health` to check current authentication status.
3. **Auth progress notifications** — The plugin sends `auth_status` notifications for key milestones.
4. **No host timeout extension needed** — QR code display and login flow are handled by the plugin, not the host.

### Authentication States

| State             | Meaning                                    | `healthy` | `connected` | `logged_in` |
|-------------------|--------------------------------------------|-----------|-------------|-------------|
| `initializing`    | Plugin is initializing                     | `true`    | `false`     | `false`     |
| `awaiting_qr`     | Waiting for QR code scan                   | `true`    | `false`     | `false`     |
| `qr_scanned`      | QR scanned, waiting for phone confirmation | `true`    | `false`     | `false`     |
| `connecting`      | Connecting to WeChat servers               | `true`    | `false`     | `false`     |
| `logged_in`       | Fully authenticated and receiving messages | `true`    | `true`      | `true`      |
| `session_expired` | Session expired, re-authentication needed  | `true`    | `false`     | `false`     |
| `error`           | Runtime error occurred                     | `false`   | varies      | varies      |

### Health Query Examples

**During QR login:**
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "healthy": true,
    "connected": false,
    "logged_in": false,
    "state": "awaiting_qr",
    "auth_info": {
      "stage": "awaiting_qr",
      "qr_path": "~/.nullclaw/wechat-ilink/default/qrcode.txt",
      "message": "Waiting for QR code scan"
    }
  }
}
```

**After successful login:**
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "healthy": true,
    "connected": true,
    "logged_in": true,
    "state": "logged_in"
  }
}
```

**On error:**
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "healthy": false,
    "connected": false,
    "logged_in": false,
    "state": "error",
    "error": "Login failed: QR code expired after max retries"
  }
}
```

---

## First-Run Login (QR Code Flow)

On first start, the plugin has no saved credentials and initiates a QR code login flow:

1. The plugin requests a QR code URL from the WeChat iLink API.
2. The QR code URL is logged to **stderr** and saved to `~/.nullclaw/wechat-ilink/<account_id>/qrcode.txt`.
3. The plugin enters `awaiting_qr` state and sends an `auth_status` notification.
4. Scan the QR code with the WeChat mobile app.
5. Confirm login on your phone when prompted.
6. On success, credentials are saved to `~/.nullclaw/wechat-ilink/<account_id>/credentials.json` (mode `0600`).
7. The plugin transitions to `logged_in` state and begins receiving messages.

The login flow has a configurable timeout (`config.timeout_ms`, default 8 minutes) and will refresh
the QR code up to `config.max_refreshes` times if it expires before being scanned.

### Finding the QR Code

When running via `nullclaw gateway` or `nullclaw channel start wechat_ilink`, look for:

```
╔════════════════════════════════════════════════════════════╗
║          WeChat QR Code Login Required                     ║
╠════════════════════════════════════════════════════════════╣
║ Scan the QR code with WeChat to login                      ║
╚════════════════════════════════════════════════════════════╝

QR Code URL: https://...
```

Or read the saved file directly:

```bash
cat ~/.nullclaw/wechat-ilink/default/qrcode.txt
```

Or check the health status:

```bash
nullclaw channel status
```

---

## Session Persistence

After a successful QR login, the plugin saves credentials and resumes automatically on subsequent starts.

### State Directory Layout

```
~/.nullclaw/wechat-ilink/<account_id>/
├── credentials.json   # Saved login token and account ID (mode 0600)
├── sync-buf.json      # Long-poll cursor for message continuity
└── qrcode.txt         # Last QR code URL (for re-scanning if needed)
```

`<account_id>` defaults to `"default"` unless overridden by the host's `runtime.account_id`.
If `runtime.state_dir` is provided by the host (and is not `"."`), the plugin uses that directory instead.

### Resume Behavior

On startup, credentials are checked in this order:

1. **Saved credential file** — `credentials.json` in the state directory
2. **Plugin config** — `config.token` + `config.account_id` if both are set
3. **Fresh login** — QR code flow if neither source has valid credentials

When resuming from saved credentials, the plugin transitions through:
- `initializing` → `connecting` → `logged_in`

### Session Expiry

WeChat iLink sessions expire after extended inactivity. When the server returns `errcode -14`, the plugin:
1. Emits a `sessionExpired` event
2. Transitions to `session_expired` state
3. Sends an `auth_status` notification
4. Stops the message loop

To recover:

```bash
rm ~/.nullclaw/wechat-ilink/default/credentials.json
nullclaw channel restart wechat_ilink
```

Or simply restart the channel — the plugin will automatically start a new QR login flow.

---

## Auth Status Notifications

The plugin sends `auth_status` notifications at key authentication milestones:

```json
// QR code generated
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "awaiting_qr",
    "qr_url": "https://...",
    "qr_path": "~/.nullclaw/wechat-ilink/default/qrcode.txt",
    "message": "Please scan QR code with WeChat"
  }
}

// QR code scanned
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "qr_scanned",
    "message": "QR code scanned, confirm on your phone..."
  }
}

// Login confirmed
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "confirmed",
    "message": "Login confirmed!"
  }
}

// Login complete
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "logged_in",
    "account_id": "wxid_...",
    "message": "Successfully logged in"
  }
}

// Session expired
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "session_expired",
    "message": "Session expired, re-authentication required"
  }
}

// Error
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "error",
    "error": "Login failed: ...",
    "timestamp": 1234567890
  }
}
```

---

## Inbound Message Routing

The plugin emits `inbound_message` notifications with the following structure:

```json
{
  "jsonrpc": "2.0",
  "method": "inbound_message",
  "params": {
    "message": {
      "sender_id": "<wechat-user-id>",
      "chat_id": "<wechat-user-id>",
      "text": "hello",
      "session_key": "wechat_ilink:<account_id>:dm:<wechat-user-id>",
      "metadata": {
        "peer_kind": "dm",
        "peer_id": "<wechat-user-id>",
        "account_id": "<account_id>"
      }
    }
  }
}
```

- **`sender_id` and `chat_id`** are both set to the WeChat user ID (DM-only).
- **`session_key`** follows the pattern `<runtime_name>:<account_id>:dm:<sender_id>`.
- **`peer_kind`** is always `"dm"` — only direct messages are handled.
- **Media attachments** are described in the `media` array as type-prefixed strings:
  `image:<url>`, `voice:<duration>ms`, `file:<name>:<size>`, `video:<duration>s`.
- **Voice-to-text** — if a voice message includes STT text from WeChat, it is extracted as the message `text`.

---

## Health Semantics

```json
{"jsonrpc":"2.0","id":4,"result":{"healthy":true,"connected":true,"logged_in":true,"state":"logged_in"}}
```

- **`healthy`** — `true` when the plugin runtime is functioning normally (no errors). `false` indicates a runtime error that may require intervention.
- **`connected`** — `true` when connected to WeChat servers and able to send/receive messages.
- **`logged_in`** — `true` when fully authenticated with valid credentials.
- **`state`** — Current authentication state (see [Authentication States](#authentication-states)).

**Important:** `healthy: false` is reserved for actual runtime errors, not for "still waiting for QR scan". Use `connected` and `logged_in` to track authentication progress.

---

## Outbound Send

The plugin accepts `send` RPCs and delivers text messages via the WeChat iLink `sendMessage` API.
It automatically resolves the `context_token` required by the iLink protocol:

1. Cached from the most recent inbound message from that user.
2. If no cached token exists, fetched on-demand via `getConfig`.

**Note:** `send` requires `logged_in: true`. If called before authentication completes, it returns an error.

Outbound `send` returns a generated `message_id` (format: `msg-<timestamp>-<counter>`) for host tracking.

---

## Typing Indicators

When the host calls `start_typing` or `stop_typing`, the plugin:

1. Looks up the cached `context_token` for the recipient.
2. Fetches a `typingTicket` from the iLink API.
3. Sends the typing status (`"typing"` or `"cancel"`) to the recipient.

**Note:** Requires `logged_in: true`.

If the typing ticket cannot be obtained, the plugin still returns `{"accepted": true}` without error.

---

## Agent Bindings

Route WeChat iLink sessions to specific named agents using NullClaw's `bindings` mechanism:

```json
{
  "bindings": [
    {
      "agent_id": "assistant",
      "match": {
        "channel": "external",
        "account_id": "wechat",
        "peer": { "kind": "dm", "id": "wechat-user-id-here" }
      }
    }
  ]
}
```

- `channel` is `"external"` (the NullClaw channel type), not `"wechat_ilink"`.
- `account_id` matches the key under `channels.external.accounts` (e.g., `"wechat"`).
- `peer.id` is the WeChat user ID as seen in `sender_id` / `chat_id`.
- To route all WeChat DMs to one agent regardless of sender, omit the `peer` field.

---

## CLI Operations

```bash
# Start the WeChat iLink channel
nullclaw channel start wechat_ilink

# Check channel status (shows auth state)
nullclaw channel status

# Restart the channel (triggers re-authentication if needed)
nullclaw channel restart wechat_ilink

# Stop the channel
nullclaw channel stop wechat_ilink
```

---

## Preflight Checklist

1. Confirm Node.js >= 20 is in `$PATH`:
   ```bash
   node --version
   ```
2. Confirm the plugin is built:
   ```bash
   ls /path/to/wechat-ilink-channel/dist/index.mjs
   ```
3. Confirm `runtime_name` does not collide with any built-in or other external channel name.
4. Confirm `transport.command` and `transport.args` point to valid paths.
5. Run `nullclaw doctor` to validate config structure.
6. Start the channel:
   ```bash
   nullclaw channel start wechat_ilink
   ```
7. Check status to see authentication progress:
   ```bash
   nullclaw channel status
   ```
8. If `state` is `awaiting_qr`, scan the QR code from stderr or from the file at `~/.nullclaw/wechat-ilink/default/qrcode.txt`.

---

## Troubleshooting

### Channel fails to start

- **`transport.command` not found**: Verify `node` is in `$PATH` or use an absolute path (e.g., `/usr/local/bin/node`).
- **Plugin crashes immediately**: Check stderr for Node.js errors. Common cause: missing `dist/index.mjs` — run `bun run build` first.
- **Manifest rejected**: The plugin returns `protocol_version: 2`. Confirm you are running a current NullClaw build.
- **`start` returns error**: Check that `runtime.name` and `runtime.account_id` are provided by the host config. Both are required.

### QR code never appears

- **Check status**: Run `nullclaw channel status` to see current auth state.
- **Network issue**: The plugin must reach `https://ilinkai.weixin.qq.com`. Check DNS and firewall rules.
- **stderr not visible**: When running as a daemon, stderr may be redirected. Check `~/.nullclaw/wechat-ilink/<account_id>/qrcode.txt` instead.

### Messages never arrive

- **Not logged in**: Check `nullclaw channel status` — `logged_in` should be `true`.
- **`allow_from` mismatch**: If `allow_from` is set to specific IDs, verify the sender's WeChat user ID is in the list. A miss logs `"Message from <id> rejected (not in allowlist)"` to stderr.
- **Only USER messages are processed**: The plugin filters on `message_type === MessageType.USER`. System messages and notifications are silently dropped.
- **Session expired**: Check status for `state: "session_expired"`. Delete `credentials.json` and restart.

### Outbound send fails

- **Not logged in**: Check that `logged_in` is `true` in health status.
- **No context token**: The plugin needs a `context_token` to send messages, cached from inbound messages. If the bot has never received a message from the target user, it attempts to fetch one via `getConfig`. If that also fails, the send may error.
- **Session expired**: Check for `state: "session_expired"`.

### Health shows healthy but messages are not flowing

- Health only checks `healthy` flag — it does not verify the long-poll loop is actively receiving.
- Check that `connected` and `logged_in` are both `true`.
- Restart the channel to force a fresh connection.

---

## Migration from v0.1.x to v0.2.0

If upgrading from v0.1.x:

1. **Update your config** — You can reduce `transport.timeout_ms` from `30000` back to the default `10000` since `start` no longer blocks for QR login.

2. **Update your monitoring** — Instead of waiting for `start` to complete, poll `health` to track authentication progress.

3. **Handle auth notifications** — Consider subscribing to `auth_status` notifications for real-time auth progress updates.

---

## Security Notes

- **Credential storage**: `credentials.json` is written with `0600` permissions (owner read/write only). It contains the bearer token and account ID.
- **Token in memory**: The `context_token` for each user is cached in memory for reply routing and is not persisted to disk.
- **Secrets in config**: Avoid putting the WeChat token directly in `config.json`. Prefer the QR login flow and file-based persistence. If you must pre-seed credentials, use `transport.env` for sensitive values.
- **stderr logging**: QR code URLs are logged to stderr. They are time-limited but should be treated as sensitive during the login window.
- **State directory**: All persistent state is written under `~/.nullclaw/wechat-ilink/<account_id>/` (or `runtime.state_dir`). Back up this directory to preserve sessions across machine migrations.

---

## Recommended Validation Sequence

```bash
# 1. Validate config structure
nullclaw doctor

# 2. Check overall status
nullclaw status

# 3. Start the channel
nullclaw channel start wechat_ilink

# 4. Check authentication status
nullclaw channel status

# 5. If awaiting_qr, scan the QR code
#    (check stderr or ~/.nullclaw/wechat-ilink/default/qrcode.txt)

# 6. Wait for logged_in: true
nullclaw channel status

# 7. Send a test message from WeChat to the logged-in account
#    and confirm it appears in NullClaw logs
```
