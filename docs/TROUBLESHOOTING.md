# 故障排除指南

## 诊断流程图

```
问题发生
    │
    ▼
┌─────────────────┐
│   查看错误日志    │
│ stderr / logs   │
└────────┬────────┘
         │
    ┌────┴────┐
    ▼         ▼
有错误信息   无错误信息
    │         │
    ▼         ▼
按错误类型   检查状态
   排查        │
    │         ▼
    │    ┌─────────────────┐
    │    │ bun run status  │
    │    └────────┬────────┘
    │             │
    │        ┌────┴────┐
    │        ▼         ▼
    │    状态异常    状态正常
    │        │         │
    │        ▼         ▼
    │   按状态排查   检查配置
    │                │
    └────────────────┘
                     │
                     ▼
                  问题解决
```

## 常见问题速查

### 🔴 严重错误

#### 1. 插件崩溃/无法启动

**症状**:
```
Error: Cannot find module 'wechat-ilink-client'
```

**解决**:
```bash
# 重新安装依赖
rm -rf node_modules bun.lock
bun install

# 重新构建
bun run build
```

#### 2. 权限错误

**症状**:
```
EACCES: permission denied, open '~/.nullclaw/wechat-ilink/...'
```

**解决**:
```bash
# 修复权限
chmod 700 ~/.nullclaw
chmod 600 ~/.nullclaw/wechat-ilink/*/credentials.json
```

### 🟡 认证问题

#### 3. 二维码不出现

**诊断**:
```bash
# 1. 检查状态
bun run status

# 期望输出:
# State: awaiting_qr
# QR Path: ~/.nullclaw/wechat-ilink/default/qrcode.txt
```

**如果状态是 `initializing`**:
- 等待几秒钟再检查
- 查看 stderr 是否有错误

**如果状态是 `error`**:
```bash
# 查看错误详情
bun run status --verbose
```

**常见原因**:
1. **网络问题**:
   ```bash
   # 测试连接
   curl -I https://ilinkai.weixin.qq.com
   ```

2. **超时太短**:
   ```json
   // 增加超时时间
   {
     "config": {
       "timeout_ms": 480000
     }
   }
   ```

#### 4. 二维码过期

**症状**: 扫描时提示二维码已过期

**解决**:
```bash
# 删除当前二维码，触发重新生成
rm ~/.nullclaw/wechat-ilink/default/qrcode.txt

# 重启渠道
nullclaw channel restart wechat_ilink
```

#### 5. 会话过期

**症状**:
```
WeChat session expired!
State: session_expired
```

**解决**:
```bash
# 方式 1: 自动重新登录
nullclaw channel restart wechat_ilink

# 方式 2: 清除凭据后重新登录
rm ~/.nullclaw/wechat-ilink/default/credentials.json
nullclaw channel restart wechat_ilink
```

### 🟢 功能问题

#### 6. 收不到消息

**诊断流程**:

```bash
# 1. 检查登录状态
bun run status
# 确认 logged_in: true

# 2. 检查白名单
cat ~/.nullclaw/config.json | grep allow_from

# 3. 检查日志
tail -f ~/.nullclaw/wechat-ilink/default/*.log
```

**可能原因**:

| 原因 | 检查方法 | 解决 |
|------|---------|------|
| 未登录 | `logged_in: false` | 完成登录流程 |
| 白名单限制 | 检查 `allow_from` | 添加发送者 ID 或设为 `["*"]` |
| 消息类型过滤 | 查看日志 | 只有 USER 类型消息会被处理 |
| 网络断开 | `connected: false` | 检查网络，等待重连 |

#### 7. 发送消息失败

**症状**:
```
Send failed: Not logged in
```

**诊断**:
```bash
# 检查登录状态
bun run status

# 确认 logged_in: true
# 如果为 false，需要重新登录
```

**症状**:
```
Send failed: No context token
```

**原因**: 需要先接收一条来自目标用户的消息，才能向其发送消息

**解决**:
- 让用户先发一条消息给机器人
- 或重启渠道重新建立会话

#### 8. 输入状态不工作

**检查**:
```bash
# 确认 capabilities
bun run status --capabilities

# 期望输出:
# typing: true
```

**限制**: 输入状态仅在 `logged_in: true` 时有效

## 状态诊断

### 状态含义速查

| 状态 | 含义 | 健康 | 操作 |
|------|------|------|------|
| `initializing` | 初始化中 | ✅ | 等待... |
| `awaiting_qr` | 等待扫码 | ✅ | 扫描二维码 |
| `qr_scanned` | 已扫码 | ✅ | 在手机上确认 |
| `connecting` | 连接中 | ✅ | 等待... |
| `logged_in` | 已登录 | ✅ | 正常使用 |
| `session_expired` | 会话过期 | ⚠️ | 重新登录 |
| `error` | 错误 | ❌ | 查看错误信息 |

### 健康状态解读

```json
{
  "healthy": true,      // 运行时正常
  "connected": false,   // 尚未连接（等待扫码）
  "logged_in": false,   // 尚未登录
  "state": "awaiting_qr"
}
```

**关键原则**:
- `healthy: false` = 需要干预的运行时错误
- `connected: false` = 可能正在等待认证
- `logged_in: false` = 尚未完成登录流程

## 调试技巧

### 启用详细日志

```bash
# 方式 1: 环境变量
LOG_LEVEL=debug node dist/index.mjs

# 方式 2: 配置文件
{
  "config": {
    "log_level": "debug"
  }
}
```

### 手动测试 RPC

```bash
# 发送 health 查询
echo '{"jsonrpc":"2.0","id":1,"method":"health"}' | node dist/index.mjs

# 发送 start 请求
echo '{"jsonrpc":"2.0","id":1,"method":"start","params":{"runtime":{"name":"test","account_id":"default"}}}' | node dist/index.mjs
```

### 监控文件变化

```bash
# 监控状态目录
watch -n 1 'ls -la ~/.nullclaw/wechat-ilink/default/'

# 监控日志
tail -f ~/.nullclaw/wechat-ilink/default/*.log 2>/dev/null || echo "No log files yet"
```

## 获取帮助

### 收集诊断信息

```bash
# 运行诊断脚本
bun run diagnose > diagnose.log 2>&1

# 包含信息:
# - Node.js 版本
# - 插件版本
# - 当前状态
# - 配置文件
# - 日志片段
```

### 提交 Issue

如果以上方法都无法解决问题，请提交 Issue 并包含：

1. **诊断日志**: `bun run diagnose`
2. **配置文件** (脱敏后)
3. **复现步骤**
4. **预期行为**
5. **实际行为**

## 预防性维护

### 定期检查

```bash
# 添加到 crontab，每天检查一次
0 9 * * * cd /path/to/wechat-ilink-channel && bun run health-check || bun run alert
```

### 备份凭据

```bash
# 备份脚本
#!/bin/bash
BACKUP_DIR="$HOME/.wechat-ilink-backups"
mkdir -p "$BACKUP_DIR"
tar czf "$BACKUP_DIR/credentials-$(date +%Y%m%d).tar.gz" ~/.nullclaw/wechat-ilink/
```

### 监控告警

```bash
# 健康检查脚本
#!/bin/bash
STATUS=$(bun run status --json)
if echo "$STATUS" | grep -q '"healthy":false'; then
  echo "WeChat iLink Channel unhealthy!" | mail -s "Alert" admin@example.com
fi
```
