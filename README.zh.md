# wechat-ilink-channel

NullClaw 外部渠道插件，通过微信 iLink 协议将微信个人号桥接到 NullClaw。
以 Node.js 子进程形式运行，通过 stdio 上的逐行 JSON-RPC 与 NullClaw host 通信。

**版本：** 0.2.0（异步认证）

**核心特性：**

- **异步二维码登录** — `start` 立即返回，认证在后台进行
- **会话恢复** — 凭据本地持久化，重启后自动复用
- **长轮询消息循环** — 入站消息通过 iLink `getUpdates` 长轮询 API 到达
- **输入状态指示器** — 声明 `capabilities.typing=true`
- **仅私聊路由** — 每个发送者的用户 ID 同时用作 `sender_id` 和 `chat_id`
- **精细化健康报告** — `healthy`、`connected` 和 `logged_in` 反映不同状态

---

## 前置条件

1. **bun** 在 `$PATH` 中可用或者使用node (**Node.js >= 20**)
2. **构建插件：**
   ```bash
   bun install    # 或: npm install
   bun run build  # 产出 dist/index.mjs
   ```
3. **一个可以扫码的微信账号**（个人号或企业号）

---

## 配置

在 `~/.nullclaw/config.json` 的 `channels.external.accounts` 下添加以下配置：

### 最小配置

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

### 完整配置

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

### 配置字段参考

#### Transport 字段（NullClaw host 侧）

| 字段 | 必填 | 说明 |
|------|------|------|
| `runtime_name` | 是 | 运行时渠道名称，用于 routing、bindings 和 CLI。必须在所有渠道中全局唯一。 |
| `transport.command` | 是 | 可执行路径。构建产物为 `.mjs` 文件时使用 `node`。 |
| `transport.args` | 否 | 参数数组。传入 `dist/index.mjs` 的绝对路径。 |
| `transport.timeout_ms` | 否 | Host RPC 超时上限（毫秒）。默认 `10000`。**注意：** 从 v0.2.0 开始，不需要为 QR 登录延长此时间。 |
| `transport.env` | 否 | 仅传给插件进程的环境变量。 |

#### 插件配置字段（`config` 对象）

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `timeout_ms` | number | `480000` | 二维码登录超时（毫秒），默认 8 分钟。 |
| `bot_type` | string | `"3"` | 微信 iLink bot type 参数。 |
| `max_refreshes` | number | `3` | 二维码过期后最大刷新次数。 |
| `base_url` | string | `"https://ilinkai.weixin.qq.com"` | 微信 iLink API 基础 URL。仅在使用自定义端点时覆盖。 |
| `cdn_base_url` | string | `"https://novac2c.cdn.weixin.qq.com/c2c"` | 媒体操作的 CDN 基础 URL。 |
| `token` | string | _(空)_ | 预存的 bearer token，用于会话恢复。通常由凭据文件自动管理。 |
| `account_id` | string | _(空)_ | 预存的账号 ID，用于会话恢复。通常由凭据文件自动管理。 |
| `allow_from` | string[] | _(空)_ | 发送者白名单。`["*"]` 允许所有发送者。为空或缺失时允许所有。 |

---

## 能力声明

插件向 NullClaw host 返回以下 manifest：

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

- **健康探针** 已支持 — host 可以监控认证和连接状态。
- **输入状态指示器** 已支持 — host 发送 `start_typing` / `stop_typing` RPC，插件将其转发到微信 iLink API。
- **流式发送** 不支持 — host 只发送 `stage: "final"` 消息。
- **富消息、编辑、删除、表情回应、已读回执** 当前实现均不支持。

---

## 异步认证流程（v0.2.0+）

从 v0.2.0 开始，插件使用**异步认证流程**：

1. **`start` 立即返回** — 插件初始化并在后台开始认证。
2. **认证状态通过 `health` 报告** — 查询 `health` 检查当前认证状态。
3. **认证进度通知** — 插件在关键里程碑发送 `auth_status` 通知。
4. **无需延长 host 超时** — 二维码展示和登录流程由插件处理，而非 host。

### 认证状态

| 状态 | 含义 | `healthy` | `connected` | `logged_in` |
|------|------|-----------|-------------|-------------|
| `initializing` | 插件初始化中 | `true` | `false` | `false` |
| `awaiting_qr` | 等待二维码扫描 | `true` | `false` | `false` |
| `qr_scanned` | 已扫码，等待手机确认 | `true` | `false` | `false` |
| `connecting` | 连接微信服务器中 | `true` | `false` | `false` |
| `logged_in` | 已认证并开始接收消息 | `true` | `true` | `true` |
| `session_expired` | 会话过期，需要重新认证 | `true` | `false` | `false` |
| `error` | 发生运行时错误 | `false` | 视情况而定 | 视情况而定 |

### Health 查询示例

**QR 登录期间：**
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

**登录成功后：**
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

**发生错误时：**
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

## 首次登录（二维码流程）

首次启动时，插件没有保存的凭据，会发起二维码登录流程：

1. 插件从微信 iLink API 请求二维码 URL。
2. 二维码 URL 输出到 **stderr** 并保存到 `~/.nullclaw/wechat-ilink/<account_id>/qrcode.txt`。
3. 插件进入 `awaiting_qr` 状态并发送 `auth_status` 通知。
4. 用微信手机端扫描二维码。
5. 在手机上确认登录。
6. 登录成功后，凭据保存到 `~/.nullclaw/wechat-ilink/<account_id>/credentials.json`（权限 `0600`）。
7. 插件转换到 `logged_in` 状态并开始接收消息。

登录流程有可配置的超时时间（`config.timeout_ms`，默认 8 分钟），二维码过期后最多刷新 `config.max_refreshes` 次。

### 查找二维码

通过 `nullclaw gateway` 或 `nullclaw channel start wechat_ilink` 运行时，查找以下 stderr 输出：

```
╔════════════════════════════════════════════════════════════╗
║          WeChat QR Code Login Required                     ║
╠════════════════════════════════════════════════════════════╣
║ Scan the QR code with WeChat to login                      ║
╚════════════════════════════════════════════════════════════╝

QR Code URL: https://...
```

也可以直接读取保存的文件：

```bash
cat ~/.nullclaw/wechat-ilink/default/qrcode.txt
```

或检查健康状态：

```bash
nullclaw channel status
```

---

## 会话持久化

二维码登录成功后，插件会保存凭据并在后续启动时自动恢复。

### 状态目录结构

```
~/.nullclaw/wechat-ilink/<account_id>/
├── credentials.json   # 保存的登录 token 和账号 ID（权限 0600）
├── sync-buf.json      # 长轮询游标，用于消息连续性
└── qrcode.txt         # 最近一次二维码 URL（需要时可重新扫描）
```

`<account_id>` 默认为 `"default"`，除非被 host 的 `runtime.account_id` 覆盖。
如果 host 提供了 `runtime.state_dir`（且不是 `"."`），插件会使用该目录而非默认路径。

### 恢复行为

启动时，插件按以下顺序检查凭据：

1. **已保存的凭据文件** — 状态目录中的 `credentials.json`
2. **插件配置** — 如果 `config.token` 和 `config.account_id` 都已设置
3. **全新登录** — 以上两个来源都没有有效凭据时，走二维码流程

从已保存凭据恢复时，插件会经历以下状态转换：
- `initializing` → `connecting` → `logged_in`

### 会话过期

微信 iLink 会话在长时间不活跃后会过期。当服务器返回 `errcode -14` 时，插件会：
1. 触发 `sessionExpired` 事件
2. 转换到 `session_expired` 状态
3. 发送 `auth_status` 通知
4. 停止消息循环

恢复方法：

```bash
rm ~/.nullclaw/wechat-ilink/default/credentials.json
nullclaw channel restart wechat_ilink
```

或直接重启渠道 — 插件会自动开始新的二维码登录流程。

---

## 认证状态通知

插件在关键认证里程碑发送 `auth_status` 通知：

```json
// 二维码已生成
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

// 二维码已扫描
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "qr_scanned",
    "message": "QR code scanned, confirm on your phone..."
  }
}

// 登录已确认
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "confirmed",
    "message": "Login confirmed!"
  }
}

// 登录完成
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "logged_in",
    "account_id": "wxid_...",
    "message": "Successfully logged in"
  }
}

// 会话过期
{
  "jsonrpc": "2.0",
  "method": "auth_status",
  "params": {
    "stage": "session_expired",
    "message": "Session expired, re-authentication required"
  }
}

// 错误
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

## 入站消息路由

插件以如下结构发送 `inbound_message` 通知：

```json
{
  "jsonrpc": "2.0",
  "method": "inbound_message",
  "params": {
    "message": {
      "sender_id": "<wechat-user-id>",
      "chat_id": "<wechat-user-id>",
      "text": "你好",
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

- **`sender_id` 和 `chat_id`** 都设为微信用户 ID（仅私聊）。
- **`session_key`** 遵循 `<runtime_name>:<account_id>:dm:<sender_id>` 模式。
- **`peer_kind`** 始终为 `"dm"` — 当前实现仅处理私聊消息。
- **媒体附件** 在 `media` 数组中以类型前缀字符串描述：`image:<url>`、`voice:<duration>ms`、`file:<name>:<size>`、`video:<duration>s`。
- **语音转文字** — 如果语音消息包含微信的 STT 文本，会被提取为消息 `text`。

---

## 健康语义

```json
{"jsonrpc":"2.0","id":4,"result":{"healthy":true,"connected":true,"logged_in":true,"state":"logged_in"}}
```

- **`healthy`** — 插件运行时正常时为 `true`。`false` 表示可能需要干预的运行时错误。
- **`connected`** — 已连接到微信服务器并能收发消息时为 `true`。
- **`logged_in`** — 使用有效凭据完成认证时为 `true`。
- **`state`** — 当前认证状态（参见[认证状态](#认证状态)）。

**重要：** `healthy: false` 保留给实际的运行时错误，而不是"还在等扫码"。使用 `connected` 和 `logged_in` 跟踪认证进度。

---

## 出站发送

插件接受 `send` RPC，通过微信 iLink `sendMessage` API 发送文本消息，并自动解析 iLink 协议所需的 `context_token`：

1. 从该用户最近一条入站消息中缓存。
2. 如果没有缓存的 token，通过 `getConfig` 按需获取。

**注意：** `send` 需要 `logged_in: true`。如果在认证完成前调用，会返回错误。

出站 `send` 返回生成的 `message_id`（格式：`msg-<timestamp>-<counter>`）供 host 追踪。

---

## 输入状态指示器

当 host 调用 `start_typing` 或 `stop_typing` 时，插件会：

1. 查找接收者的缓存 `context_token`。
2. 从 iLink API 获取 `typingTicket`。
3. 向接收者发送输入状态（`"typing"` 或 `"cancel"`）。

**注意：** 需要 `logged_in: true`。

如果无法获取 typing ticket，插件仍然返回 `{"accepted": true}` 而不报错。

---

## Agent 绑定

微信 iLink 会话可以通过 NullClaw 标准的 `bindings` 机制路由到特定的命名 agent：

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

- `channel` 是 `"external"`（NullClaw 渠道类型），不是 `"wechat_ilink"`。
- `account_id` 对应 `channels.external.accounts` 下的键名（例如 `"wechat"`）。
- `peer.id` 是 `sender_id` / `chat_id` 中看到的微信用户 ID。
- 如果要将所有微信私聊路由到同一个 agent（不区分发送者），省略 `peer` 字段即可。

---

## CLI 操作

```bash
# 启动微信 iLink 渠道
nullclaw channel start wechat_ilink

# 检查渠道状态（显示认证状态）
nullclaw channel status

# 重启渠道（如需要则触发重新认证）
nullclaw channel restart wechat_ilink

# 停止渠道
nullclaw channel stop wechat_ilink
```

---

## 上线前检查清单

1. 确认 Node.js >= 20 在 `$PATH` 中：
   ```bash
   node --version
   ```
2. 确认插件已构建：
   ```bash
   ls /path/to/wechat-ilink-channel/dist/index.mjs
   ```
3. 确认 `runtime_name` 不与任何内置或其他外部渠道名称冲突。
4. 确认 `transport.command` 和 `transport.args` 指向有效路径。
5. 运行 `nullclaw doctor` 验证配置结构。
6. 启动渠道：
   ```bash
   nullclaw channel start wechat_ilink
   ```
7. 检查状态查看认证进度：
   ```bash
   nullclaw channel status
   ```
8. 如果 `state` 是 `awaiting_qr`，从 stderr 或文件 `~/.nullclaw/wechat-ilink/default/qrcode.txt` 扫描二维码。

---

## 排障

### 渠道启动失败

- **`transport.command` 找不到**：确认 `node` 在 `$PATH` 中，或使用绝对路径（例如 `/usr/local/bin/node`）。
- **插件立即崩溃**：检查 stderr 中的 Node.js 错误。常见原因：缺少 `dist/index.mjs`（先运行 `bun run build`）。
- **Manifest 被拒绝**：插件返回 `protocol_version: 2`。如果 host 拒绝，确认你运行的是最新版 NullClaw。
- **`start` 返回错误**：检查 host 配置是否提供了 `runtime.name` 和 `runtime.account_id`，两者都是必填的。

### 二维码不出现

- **检查状态**：运行 `nullclaw channel status` 查看当前认证状态。
- **网络问题**：插件必须能访问 `https://ilinkai.weixin.qq.com`。检查 DNS 和防火墙规则。
- **stderr 不可见**：以 daemon 模式运行时，stderr 可能被重定向。改为检查 `~/.nullclaw/wechat-ilink/<account_id>/qrcode.txt`。

### 消息收不到

- **未登录**：检查 `nullclaw channel status` — `logged_in` 应该是 `true`。
- **`allow_from` 不匹配**：如果 `allow_from` 设置了特定 ID，确认发送者的微信用户 ID 在列表中。白名单未命中会在 stderr 输出 `"Message from <id> rejected (not in allowlist)"`。
- **只处理 USER 类型消息**：插件过滤 `message_type === MessageType.USER`。系统消息、通知等其他类型会被静默丢弃。
- **会话过期**：检查状态是否为 `state: "session_expired"`。删除 `credentials.json` 并重启。

### 出站发送失败

- **未登录**：确认健康状态中 `logged_in` 为 `true`。
- **没有 context token**：插件需要 `context_token` 来发送消息，从入站消息中缓存。如果 bot 从未收到过目标用户的消息，插件会尝试通过 `getConfig` 获取。如果也失败，发送可能报错。
- **会话过期**：检查是否为 `state: "session_expired"`。

### 健康显示正常但消息不流通

- 健康检查只验证 `healthy` 标志 — 不验证长轮询循环是否在活跃接收。
- 确认 `connected` 和 `logged_in` 都为 `true`。
- 重启渠道以强制建立新连接。

---

## 从 v0.1.x 迁移到 v0.2.0

如果从 v0.1.x 升级：

1. **更新配置** — 可以将 `transport.timeout_ms` 从 `30000` 恢复为默认 `10000`，因为 `start` 不再阻塞等待 QR 登录。

2. **更新监控方式** — 不再等待 `start` 完成，而是轮询 `health` 来跟踪认证进度。

3. **处理认证通知** — 考虑订阅 `auth_status` 通知以获取实时认证进度更新。

---

## 安全注意事项

- **凭据存储**：`credentials.json` 以 `0600` 权限写入（仅所有者可读写）。文件包含 bearer token 和账号 ID。
- **内存中的 token**：每个用户的 `context_token` 缓存在内存中用于回复路由，不会持久化到磁盘。
- **配置中的密钥**：避免将微信 token 直接写入 `config.json`。建议让插件通过二维码登录流程和文件持久化自动管理凭据。如果必须预置凭据，使用 `transport.env` 传递敏感值。
- **stderr 日志**：插件会将二维码 URL 和状态消息输出到 stderr。二维码 URL 有时间限制，但在登录窗口期间仍应视为敏感信息。
- **状态目录**：所有持久化状态写入 `~/.nullclaw/wechat-ilink/<account_id>/`（或 `runtime.state_dir`）。如需跨机器迁移会话，请备份此目录。

---

## 推荐验证流程

```bash
# 1. 验证配置结构
nullclaw doctor

# 2. 检查整体状态
nullclaw status

# 3. 启动渠道
nullclaw channel start wechat_ilink

# 4. 检查认证状态
nullclaw channel status

# 5. 如果是 awaiting_qr，扫描二维码
#    （查看 stderr 或 ~/.nullclaw/wechat-ilink/default/qrcode.txt）

# 6. 等待 logged_in: true
nullclaw channel status

# 7. 从微信向已登录账号发送测试消息
#    确认消息出现在 NullClaw 日志中
```
