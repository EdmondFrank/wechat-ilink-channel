# 快速开始指南

## 5 分钟快速启动

### 1. 安装依赖

```bash
# 克隆仓库
git clone <repository-url>
cd wechat-ilink-channel

# 安装依赖
bun install
# 或
npm install

# 构建项目
bun run build
```

### 2. 运行交互式配置

```bash
bun run setup
# 或
npm run setup
```

这将引导你完成：
- 检测 Node.js 版本
- 选择配置路径
- 生成配置文件
- 验证配置

### 3. 启动插件

```bash
# 方式 1: 直接运行（用于测试）
node dist/index.mjs

# 方式 2: 通过 NullClaw 启动
nullclaw channel start wechat_ilink
```

### 4. 查看状态

```bash
# 方式 1: 使用状态监控脚本
bun run status

# 方式 2: 通过 NullClaw
nullclaw channel status

# 方式 3: 直接查看 QR 码
cat ~/.nullclaw/wechat-ilink/default/qrcode.txt
```

### 5. 扫码登录

1. 打开微信手机端
2. 点击右上角 "+" → "扫一扫"
3. 扫描终端显示的二维码或从文件读取
4. 在手机上确认登录

## 配置示例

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

### 带白名单的配置

```json
{
  "channels": {
    "external": {
      "accounts": {
        "wechat": {
          "runtime_name": "wechat_ilink",
          "transport": {
            "command": "node",
            "args": ["/absolute/path/to/wechat-ilink-channel/dist/index.mjs"]
          },
          "config": {
            "allow_from": ["wxid_xxx", "wxid_yyy"],
            "timeout_ms": 480000
          }
        }
      }
    }
  }
}
```

## 测试连接

### 发送测试消息

```bash
# 使用测试脚本
bun run test:send --target <wxid> --message "Hello"
```

### 接收消息测试

```bash
# 监听入站消息
bun run test:receive
```

## 常见问题

### Q: 二维码不显示？

A: 检查以下几点：
1. 运行 `bun run status` 查看当前状态
2. 检查网络连接：`curl https://ilinkai.weixin.qq.com`
3. 查看日志：`tail -f ~/.nullclaw/wechat-ilink/default/*.log`

### Q: 如何重新登录？

A: 删除凭据文件并重启：
```bash
rm ~/.nullclaw/wechat-ilink/default/credentials.json
nullclaw channel restart wechat_ilink
```

### Q: 如何查看详细日志？

A: 设置环境变量：
```bash
LOG_LEVEL=debug node dist/index.mjs
```

## 下一步

- 阅读 [完整文档](../README.zh.md)
- 查看 [架构文档](./ARCHITECTURE.md)
- 了解 [故障排除](./TROUBLESHOOTING.md)
