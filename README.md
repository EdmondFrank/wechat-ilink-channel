# wechat-ilink-channel

A NullClaw external channel plugin that bridges WeChat personal
accounts via the WeChat iLink protocol. Runs as a Node.js child process
communicating over line-delimited JSON-RPC on stdio.

**Key characteristics:**

- **QR code login** — first-run authentication requires scanning a QR code with the WeChat mobile app
- **Session resume** — credentials are persisted locally and reused on restart
- **Long-poll message loop** — inbound messages arrive via the iLink `getUpdates` long-poll API
- **Typing indicators** — advertises `capabilities.typing=true`
- **DM-only routing** — each sender's user ID is used as both `sender_id` and `chat_id`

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
            "timeout_ms": 30000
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
            "timeout_ms": 30000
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

| Field | Required | Description |
|-------|----------|-------------|
| `runtime_name` | Yes | Runtime channel name for routing, bindings, and CLI. Must be unique across all channels. |
| `transport.command` | Yes | Executable path. Use `node` when the built artifact is an `.mjs` file. |
| `transport.args` | No | Argument vector. Pass the absolute path to `dist/index.mjs`. |
| `transport.timeout_ms` | No | Host RPC timeout upper bound (ms). Default: `10000`. Recommended: `30000` for QR login flows. |
| `transport.env` | No | Environment variables forwarded only to the plugin process. |

#### Plugin Config Fields (`config` object)

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `timeout_ms` | number | `480000` | QR code login timeout in milliseconds (8 minutes). |
| `bot_type` | string | `"3"` | WeChat iLink bot type parameter. |
| `max_refreshes` | number | `3` | Maximum QR code refresh attempts on expiry before giving up. |
| `base_url` | string | `"https://ilinkai.weixin.qq.com"` | WeChat iLink API base URL. Override only for custom endpoints. |
| `cdn_base_url` | string | `"https://novac2c.cdn.weixin.qq.com/c2c"` | CDN base URL for media operations. |
| `token` | string | _(empty)_ | Pre-saved bearer token for session resume. Normally auto-managed via credential files. |
| `account_id` | string | _(empty)_ | Pre-saved account ID for session resume. Normally auto-managed via credential files. |
| `allow_from` | string[] | _(empty)_ | Sender allowlist. `["*"]` allows all senders. Empty or absent means allow all. |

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

- **Health probes** are supported — the host can monitor whether the WeChat session is alive.
- **Typing indicators** are supported — `start_typing` / `stop_typing` RPCs are forwarded to the WeChat iLink API.
- **Streaming** is not supported — the host sends only `stage: "final"` messages.
- **Rich messages, edits, deletes, reactions, and read receipts** are not supported.

---

## First-Run Login (QR Code Flow)

On first start, the plugin has no saved credentials and initiates a QR code login flow:

1. The plugin requests a QR code URL from the WeChat iLink API.
2. The QR code URL is logged to **stderr** and saved to `~/.nullclaw/wechat-ilink/<account_id>/qrcode.txt`.
3. Scan the QR code with the WeChat mobile app.
4. Confirm login on your phone when prompted.
5. On success, credentials are saved to `~/.nullclaw/wechat-ilink/<account_id>/credentials.json` (mode `0600`).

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

### Session Expiry

WeChat iLink sessions expire after extended inactivity. When the server returns `errcode -14`, the plugin
emits a `sessionExpired` event, logs a warning to stderr, and stops the message loop.

To recover:

```bash
rm ~/.nullclaw/wechat-ilink/default/credentials.json
nullclaw channel start wechat_ilink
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
{"jsonrpc":"2.0","id":4,"result":{"healthy":true,"connected":true,"logged_in":true}}
```

- **`healthy`** is `true` only when the plugin is running AND the WeChat client is initialized.
- **`connected`** and **`logged_in`** mirror the `healthy` flag.
- If the long-poll loop crashes or the session expires, health transitions to `false`.

---

## Outbound Send

The plugin accepts `send` RPCs and delivers text messages via the WeChat iLink `sendMessage` API.
It automatically resolves the `context_token` required by the iLink protocol:

1. Cached from the most recent inbound message from that user.
2. If no cached token exists, fetched on-demand via `getConfig`.

Outbound `send` returns a generated `message_id` (format: `msg-<timestamp>-<counter>`) for host tracking.

---

## Typing Indicators

When the host calls `start_typing` or `stop_typing`, the plugin:

1. Looks up the cached `context_token` for the recipient.
2. Fetches a `typingTicket` from the iLink API.
3. Sends the typing status (`"typing"` or `"cancel"`) to the recipient.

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

# Start all external channels
nullclaw channel start external

# Check channel health
nullclaw channel status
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
6. Start the channel and watch stderr for the QR code prompt (first run) or
   `"Resumed WeChat session"` (subsequent runs).

---
## Troubleshooting

### Channel fails to start

- **`transport.command` not found**: Verify `node` is in `$PATH` or use an absolute path (e.g., `/usr/local/bin/node`).
- **Plugin crashes immediately**: Check stderr for Node.js errors. Common cause: missing `dist/index.mjs` — run `bun run build` first.
- **Manifest rejected**: The plugin returns `protocol_version: 2`. Confirm you are running a current NullClaw build.
- **`start` returns error**: Check that `runtime.name` and `runtime.account_id` are provided by the host config. Both are required.

### QR code never appears

- **Timeout too short**: Increase `transport.timeout_ms` to at least `30000` so the host does not kill the plugin before the QR code is generated.
- **Network issue**: The plugin must reach `https://ilinkai.weixin.qq.com`. Check DNS and firewall rules.
- **stderr not visible**: When running as a daemon, stderr may be redirected. Check `~/.nullclaw/wechat-ilink/<account_id>/qrcode.txt` instead.

### Messages never arrive

- **`allow_from` mismatch**: If `allow_from` is set to specific IDs, verify the sender's WeChat user ID is in the list. A miss logs `"Message from <id> rejected (not in allowlist)"` to stderr.
- **Only USER messages are processed**: The plugin filters on `message_type === MessageType.USER`. System messages and notifications are silently dropped.
- **Session expired**: Check stderr for `"WeChat session expired!"`. Delete `credentials.json` and restart.
- **Long-poll loop crashed**: Check stderr for `"WeChat client start error"`. Health probes will report unhealthy.

### Outbound send fails

- **No context token**: The plugin needs a `context_token` to send messages, cached from inbound messages. If the bot has never received a message from the target user, it attempts to fetch one via `getConfig`. If that also fails, the send may error.
- **Session expired**: Check for `errcode -14`.

### Health shows healthy but messages are not flowing

- Health only checks `isRunning && client !== null` — it does not verify the long-poll loop is actively receiving.
- Restart the channel to force a fresh connection.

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

# 3. Start the channel (watch stderr for QR code on first run)
nullclaw channel start wechat_ilink

# 4. Verify channel health
nullclaw channel status

# 5. Send a test message from WeChat to the logged-in account
#    and confirm it appears in NullClaw logs
```
