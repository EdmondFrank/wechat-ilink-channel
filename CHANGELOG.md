# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2025-01-XX

### Added
- **Async Authentication Flow**: `start` method now returns immediately without blocking for QR code login
- **Fine-grained Health Reporting**: Separate `healthy`, `connected`, and `logged_in` status indicators
- **Auth Status Notifications**: New `auth_status` notifications for real-time authentication progress
- **Interactive Setup Script**: `bun run setup` for guided configuration
- **Status Monitor Script**: `bun run status` for visual status monitoring with watch mode
- **Comprehensive Documentation**: Added architecture docs, quickstart guide, and troubleshooting guide
- **Example Configurations**: Minimal and full configuration examples
- **Type Declarations**: Added TypeScript declarations for `wechat-ilink-client`

### Changed
- **Breaking**: `start` method no longer waits for authentication to complete
- **Breaking**: `health` response format updated with `state` field and `auth_info`
- **Improved**: QR code login timeout no longer requires extending host timeout
- **Improved**: Better error handling with structured error states

### Migration Guide from 0.1.x

1. Update your NullClaw configuration:
   ```json
   // Before
   "timeout_ms": 30000
   
   // After (can use default)
   "timeout_ms": 10000
   ```

2. Update your health checking logic:
   ```javascript
   // Before
   if (result.healthy) {
     // assume logged in
   }
   
   // After
   if (result.logged_in) {
     // confirmed logged in
   } else if (result.state === 'awaiting_qr') {
     // show QR code to user
   }
   ```

3. Handle new auth notifications:
   ```javascript
   // Subscribe to auth_status notifications
   if (notification.method === 'auth_status') {
     console.log('Auth stage:', notification.params.stage);
   }
   ```

## [0.1.0] - 2025-01-XX

### Added
- Initial release
- WeChat iLink protocol integration
- QR code login flow
- Session persistence
- Long-poll message receiving
- Typing indicators
- DM-only routing
- Basic health checks

---

## Release Checklist

### Before Release
- [ ] Update version in `package.json`
- [ ] Update version in `src/index.ts`
- [ ] Update `CHANGELOG.md`
- [ ] Run `bun run typecheck`
- [ ] Run `bun run build`
- [ ] Test all features manually
- [ ] Update documentation

### Release Commands
```bash
# Build
bun run build

# Tag
git tag -a v0.2.0 -m "Release version 0.2.0"
git push origin v0.2.0

# Publish (if applicable)
npm publish
```
