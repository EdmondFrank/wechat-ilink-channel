# WeChat iLink Channel 架构文档

## 系统架构图

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              NullClaw Host                                  │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐ │
│  │   Gateway   │  │   Router    │  │   Agent     │  │   Channel Manager   │ │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └──────────┬──────────┘ │
│         │                │                │                    │            │
│         └────────────────┴────────────────┴────────────────────┘            │
│                                    │                                        │
│                         JSON-RPC over stdio                                 │
│                                    │                                        │
└────────────────────────────────────┼────────────────────────────────────────┘
                                     │
┌────────────────────────────────────┼────────────────────────────────────────┐
│                         WeChat iLink Channel                                │
│  ┌─────────────────────────────────┴─────────────────────────────────────┐  │
│  │                         JSON-RPC Handler                              │  │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────┐ │  │
│  │  │  start   │ │  stop    │ │  health  │ │  send    │ │start/stop    │ │  │
│  │  │          │ │          │ │          │ │          │ │typing        │ │  │
│  │  └────┬─────┘ └────┬─────┘ └────┬─────┘ └────┬─────┘ └──────┬───────┘ │  │
│  │       └────────────┴────────────┴────────────┴─———──────────┘         │  │
│  └─────────────────────────────────┬─────────────────────────────────────┘  │
│                                    │                                        │
│  ┌─────────────────────────────────┴─────────────────────────────────────┐  │
│  │                      Authentication Manager                           │  │
│  │                                                                       │  │
│  │   ┌──────────┐    ┌──────────┐    ┌──────────┐    ┌──────────┐        │  │
│  │   │INITIALIZE│───▶│AWAITING  │───▶│QR_SCANNED│───▶│LOGGED_IN │        │  │
│  │   │          │    │   QR     │    │          │    │          │        │  │
│  │   └──────────┘    └──────────┘    └──────────┘    └──────────┘        │  │
│  │        │               │                │                │            │  │
│  │        ▼               ▼                ▼                ▼            │  │
│  │   ┌──────────┐    ┌──────────┐    ┌──────────┐    ┌──────────┐        │  │
│  │   │  ERROR   │◄───│ QR_EXPI  │    │CONFIRMED │    │SESSION   │        │  │
│  │   │          │    │          │    │          │    │_EXPIRED  │        │  │
│  │   └──────────┘    └──────────┘    └──────────┘    └──────────┘        │  │
│  │                                                                       │  │
│  └─────────────────────────────────┬─────────────────────────────────────┘  │
│                                    │                                        │
│  ┌─────────────────────────────────┴─────────────────────────────────────┐  │
│  │                       Message Handler                                 │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐                 │  │
│  │  │ Inbound Msg  │  │ Outbound Msg │  │  Typing Ind  │                 │  │
│  │  │   Receiver   │  │   Sender     │  │  Controller  │                 │  │
│  │  └──────────────┘  └──────────────┘  └──────────────┘                 │  │
│  └─────────────────────────────────┬─────────────────────────────────────┘  │
│                                    │                                        │
└────────────────────────────────────┼────────────────────────────────────────┘
                                     │
                                     ▼ HTTP/WebSocket
┌─────────────────────────────────────────────────────────────────────────────┐
│                           WeChat iLink API                                  │
│                    https://ilinkai.weixin.qq.com                            │
└─────────────────────────────────────────────────────────────────────────────┘
```

## 认证状态机

```
                    ┌─────────────────┐
                    │   INITIALIZING  │
                    │   (初始化中)     │
                    └────────┬────────┘
                             │
                             ▼
                    ┌─────────────────┐
         ┌─────────│   AWAITING_QR   │◄────────┐
         │         │  (等待二维码)    │         │
         │         └────────┬────────┘         │
         │                  │                  │
         │                  ▼                  │
         │         ┌─────────────────┐         │
         │         │   QR_SCANNED    │         │
         │         │  (已扫码待确认)  │         │
         │         └────────┬────────┘         │
         │                  │                  │
         │                  ▼                  │
         │         ┌─────────────────┐         │
         │         │    CONFIRMED    │         │
         │         │   (已确认登录)   │         │
         │         └────────┬────────┘         │
         │                  │                  │
         │                  ▼                  │
         │         ┌─────────────────┐         │
         │         │    LOGGED_IN    │─────────┘
         │         │   (已登录)       │  (session expired)
         │         └────────┬────────┘
         │                  │
         │                  ▼
         │         ┌─────────────────┐
         │         │ SESSION_EXPIRED │
         │         │  (会话过期)      │
         │         └─────────────────┘
         │
         │         ┌─────────────────┐
         └────────►│     ERROR       │
                   │   (错误状态)     │
                   └─────────────────┘
```

## 数据流图

### 入站消息流

```
WeChat Server
     │
     │ HTTP Long Poll
     ▼
┌─────────────────┐
│  WeChatClient   │
│   (getUpdates)  │
└────────┬────────┘
         │
         │ WeixinMessage
         ▼
┌─────────────────┐
│  Message Parser │
│  (extract text, │
│   media, etc.)  │
└────────┬────────┘
         │
         │ InboundMessage
         ▼
┌─────────────────┐
│  Allowlist Check│
└────────┬────────┘
         │
         │ JSON-RPC Notification
         ▼
┌─────────────────┐
│  NullClaw Host  │
│ (inbound_message)│
└─────────────────┘
```

### 出站消息流

```
┌─────────────────┐
│  NullClaw Host  │
│  (send RPC)     │
└────────┬────────┘
         │
         │ JSON-RPC Request
         ▼
┌─────────────────┐
│  Context Token  │
│  Resolver       │
│ (cache/getConfig)│
└────────┬────────┘
         │
         │ context_token
         ▼
┌─────────────────┐
│  WeChatClient   │
│  (sendMessage)  │
└────────┬────────┘
         │
         │ HTTP POST
         ▼
┌─────────────────┐
│  WeChat Server  │
└─────────────────┘
```

## 模块职责

### 1. JSON-RPC Handler
- 处理来自 NullClaw Host 的所有 RPC 请求
- 方法路由和参数验证
- 响应格式化

### 2. Authentication Manager
- 管理认证状态机
- 处理 QR 码登录流程
- 会话恢复和过期处理
- 发送认证状态通知

### 3. Message Handler
- 入站消息解析和处理
- 出站消息发送
- 输入状态指示器控制
- 上下文令牌管理

### 4. State Persistence
- 凭据保存和加载
- 同步缓冲区管理
- QR 码文件管理

## 关键数据结构

### PluginState (认证状态)
```typescript
enum PluginState {
  INITIALIZING = "initializing",
  AWAITING_QR = "awaiting_qr",
  QR_SCANNED = "qr_scanned",
  CONNECTING = "connecting",
  CONNECTED = "connected",
  LOGGED_IN = "logged_in",
  SESSION_EXPIRED = "session_expired",
  ERROR = "error",
}
```

### ConnectionState (连接状态)
```typescript
interface ConnectionState {
  initialized: boolean;   // 插件是否已完成初始化
  connected: boolean;     // 是否已连接到微信服务器
  loggedIn: boolean;      // 是否已完成登录认证
  healthy: boolean;       // 运行时是否健康（无异常）
  error: string | null;   // 错误信息
}
```

### Health Response
```typescript
interface HealthResponse {
  healthy: boolean;       // 运行时健康状态
  connected: boolean;     // 连接状态
  logged_in: boolean;     // 登录状态
  state: PluginState;     // 当前认证状态
  auth_info?: {           // 认证详情（可选）
    stage: string;
    qr_path?: string;
    message: string;
  };
  error?: string;         // 错误信息（仅在 error 状态时）
}
```

## 文件结构

```
wechat-ilink-channel/
├── src/
│   ├── index.ts              # 入口文件
│   ├── types/
│   │   └── wechat-ilink-client.d.ts  # 类型声明
│   ├── core/
│   │   ├── rpc-handler.ts    # JSON-RPC 处理
│   │   ├── auth-manager.ts   # 认证管理
│   │   └── message-handler.ts # 消息处理
│   └── utils/
│       ├── state.ts          # 状态管理
│       ├── logger.ts         # 日志工具
│       └── config.ts         # 配置验证
├── scripts/
│   ├── setup.ts              # 交互式配置工具
│   ├── status.ts             # 状态监控脚本
│   └── test-connection.ts    # 连接测试工具
├── examples/
│   ├── minimal-config.json   # 最小配置示例
│   └── full-config.json      # 完整配置示例
├── docs/
│   ├── ARCHITECTURE.md       # 架构文档
│   ├── QUICKSTART.md         # 快速开始
│   └── TROUBLESHOOTING.md    # 故障排除
├── dist/                     # 构建输出
├── README.md                 # 英文文档
├── README.zh.md              # 中文文档
└── package.json
```

## 性能考虑

1. **长轮询优化**: 使用 sync-buf 实现消息连续性，避免消息丢失
2. **内存管理**: 上下文令牌缓存有上限，防止内存泄漏
3. **错误重试**: 网络错误有指数退避重试机制
4. **状态检查**: Health 查询是轻量级的，不触发网络请求

## 安全考虑

1. **凭据存储**: 使用 0600 权限保存凭据文件
2. **令牌管理**: 上下文令牌仅保存在内存中
3. **输入验证**: 所有 RPC 参数都经过验证
4. **日志脱敏**: 敏感信息（如 token）不会写入日志
