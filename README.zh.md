# wechat-ilink-channel

NullClaw 外部渠道插件，通过微信 iLink 协议将微信个人号桥接到 NullClaw。
以 Node.js 子进程形式运行，通过 stdio 上的逐行 JSON-RPC 与 NullClaw host 通信。

**核心特性：**

- **二维码登录** — 首次认证需要用微信手机端扫码
- **会话恢复** — 凭据本地持久化，重启后自动复用
- **长轮询消息循环** — 入站消息通过 iLink `getUpdates` 长轮询 API 到达
- **输入状态指示器** — 声明 `capabilities.typing=true`
- **仅私聊路由** — 每个发送者的用户 ID 同时用作 `sender_id` 和 `chat_id`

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
            "command": "bun",
            "args": ["/absolute/path/to/wechat-ilink-channel/src/index.ts"],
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

### 完整配置

```json
{
  "channels": {
    "external": {
      "accounts": {
        "wechat": {
          "runtime_name": "wechat_ilink",
          "transport": {
            "command": "bun",
            "args": ["/absolute/path/to/wechat-ilink-channel/src/index.ts"],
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
### 配置字段参考

#### Transport 字段（NullClaw host 侧）

| 字段 | 必填 | 说明 |
|------|------|------|
| `runtime_name` | 是 | 运行时渠道名称，用于 routing、bindings 和 CLI。必须在所有渠道中全局唯一。 |
| `transport.command` | 是 | 可执行路径。构建产物为 `.mjs` 文件时使用 `node`。 |
| `transport.args` | 否 | 参数数组。传入 `dist/index.mjs` 的绝对路径。 |
| `transport.timeout_ms` | 否 | Host RPC 超时上限（毫秒）。默认 `10000`。建议设为 `30000` 以适应二维码登录流程。 |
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

- **健康探针** 已支持 — host 可以监控微信会话是否存活并已连接。
- **输入状态指示器** 已支持 — host 发送 `start_typing` / `stop_typing` RPC，插件将其转发到微信 iLink API。
- **流式发送** 不支持 — host 只发送 `stage: "final"` 消息。
- **富消息、编辑、删除、表情回应、已读回执** 当前实现均不支持。

---

## 首次登录（二维码流程）

首次启动时，插件没有保存的凭据，会发起二维码登录流程：

1. 插件从微信 iLink API 请求二维码 URL。
2. 二维码 URL 输出到 **stderr** 并保存到 `~/.nullclaw/wechat-ilink/<account_id>/qrcode.txt`。
3. 用微信手机端扫描二维码。
4. 在手机上确认登录。
5. 登录成功后，凭据保存到 `~/.nullclaw/wechat-ilink/<account_id>/credentials.json`（权限 `0600`）。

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

### 会话过期

微信 iLink 会话在长时间不活跃后会过期。当服务器返回 `errcode -14` 时，插件会触发
`sessionExpired` 事件，在 stderr 输出警告，并停止消息循环。

恢复方法：

```bash
rm ~/.nullclaw/wechat-ilink/default/credentials.json
nullclaw channel start wechat_ilink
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
- **`session_key`** 遵循 `<runtime_name>:<account_id>:dm:<sender_id>` 模式，为每个微信联系人创建独立会话。
- **`peer_kind`** 始终为 `"dm"` — 当前实现仅处理私聊消息。
- **媒体附件** 在 `media` 数组中以类型前缀字符串描述：`image:<url>`、`voice:<duration>ms`、`file:<name>:<size>`、`video:<duration>s`。
- **语音转文字** — 如果语音消息包含微信的 STT 文本，会被提取为消息 `text`。

---

## 健康语义

```json
{"jsonrpc":"2.0","id":4,"result":{"healthy":true,"connected":true,"logged_in":true}}
```

- **`healthy`** 仅在插件正在运行且微信客户端已初始化时为 `true`。
- **`connected`** 和 **`logged_in`** 与 `healthy` 标志一致。
- 如果长轮询循环崩溃或会话过期，健康状态转为 `false`，host 的 supervision 会检测到降级状态。

---

## 出站发送

插件接受 `send` RPC，通过微信 iLink `sendMessage` API 发送文本消息，并自动解析 iLink 协议所需的 `context_token`：

1. 从该用户最近一条入站消息中缓存。
2. 如果没有缓存的 token，通过 `getConfig` 按需获取。

出站 `send` 返回生成的 `message_id`（格式：`msg-<timestamp>-<counter>`）供 host 追踪。

---

## 输入状态指示器

当 host 调用 `start_typing` 或 `stop_typing` 时，插件会：

1. 查找接收者的缓存 `context_token`。
2. 从 iLink API 获取 `typingTicket`。
3. 向接收者发送输入状态（`"typing"` 或 `"cancel"`）。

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

# 启动所有外部渠道
nullclaw channel start external

# 检查渠道健康状态
nullclaw channel status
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
6. 启动渠道，观察 stderr 中的二维码提示（首次运行）或 `"Resumed WeChat session"`（后续运行）。

---

## 排障

### 渠道启动失败

- **`transport.command` 找不到**：确认 `node` 在 `$PATH` 中，或使用绝对路径（例如 `/usr/local/bin/node`）。
- **插件立即崩溃**：检查 stderr 中的 Node.js 错误。常见原因：缺少 `dist/index.mjs`（先运行 `bun run build`）。
- **Manifest 被拒绝**：插件返回 `protocol_version: 2`。如果 host 拒绝，确认你运行的是最新版 NullClaw。
- **`start` 返回错误**：检查 host 配置是否提供了 `runtime.name` 和 `runtime.account_id`，两者都是必填的。

### 二维码不出现

- **超时太短**：将 `transport.timeout_ms` 增加到至少 `30000`，避免 host 在二维码生成前就杀掉插件进程。
- **网络问题**：插件必须能访问 `https://ilinkai.weixin.qq.com`。检查 DNS 和防火墙规则。
- **stderr 不可见**：以 daemon 模式运行时，stderr 可能被重定向。改为检查 `~/.nullclaw/wechat-ilink/<account_id>/qrcode.txt`。

### 消息收不到

- **`allow_from` 不匹配**：如果 `allow_from` 设置了特定 ID，确认发送者的微信用户 ID 在列表中。白名单未命中会在 stderr 输出 `"Message from <id> rejected (not in allowlist)"`。
- **只处理 USER 类型消息**：插件过滤 `message_type === MessageType.USER`。系统消息、通知等其他类型会被静默丢弃。
- **会话过期**：检查 stderr 中是否有 `"WeChat session expired!"`。删除 `credentials.json` 并重启。
- **长轮询循环崩溃**：检查 stderr 中是否有 `"WeChat client start error"`。健康探针会报告不健康。

### 出站发送失败

- **没有 context token**：插件需要 `context_token` 来发送消息，从入站消息中缓存。如果 bot 从未收到过目标用户的消息，插件会尝试通过 `getConfig` 获取。如果也失败，发送可能报错。
- **会话过期**：与入站相同 — 检查 `errcode -14`。

### 健康显示正常但消息不流通

- 健康检查只验证 `isRunning && client !== null`，不验证长轮询循环是否在活跃接收。如果循环静默停滞，健康状态可能滞后于实际情况。
- 重启渠道以强制建立新连接。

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

# 3. 启动渠道（首次运行时观察 stderr 中的二维码）
nullclaw channel start wechat_ilink

# 4. 验证渠道健康状态
nullclaw channel status

# 5. 从微信向已登录账号发送测试消息
#    确认消息出现在 NullClaw 日志中
```
