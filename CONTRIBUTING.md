# Contributing to WeChat iLink Channel

Thank you for your interest in contributing! This document provides guidelines and instructions for contributing to this project.

## Development Setup

### Prerequisites

- Node.js >= 20
- bun (recommended) or npm
- Git

### Setup

```bash
# Clone the repository
git clone <repository-url>
cd wechat-ilink-channel

# Install dependencies
bun install

# Build the project
bun run build

# Run type checking
bun run typecheck
```

## Project Structure

```
wechat-ilink-channel/
├── src/
│   ├── index.ts              # Main entry point
│   └── types/
│       └── wechat-ilink-client.d.ts  # Type declarations
├── scripts/
│   ├── setup.ts              # Interactive setup
│   └── status.ts             # Status monitor
├── examples/                 # Configuration examples
├── docs/                     # Documentation
├── dist/                     # Build output (generated)
└── tests/                    # Test files
```

## Development Workflow

### 1. Create a Branch

```bash
git checkout -b feature/your-feature-name
# or
git checkout -b fix/your-bug-fix
```

### 2. Make Changes

- Follow the existing code style
- Add TypeScript types for all new code
- Update documentation if needed

### 3. Test Your Changes

```bash
# Type checking
bun run typecheck

# Build
bun run build

# Manual testing
node dist/index.mjs
```

### 4. Commit

We follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add new feature
fix: fix a bug
docs: update documentation
style: formatting changes
refactor: code restructuring
test: add tests
chore: maintenance tasks
```

Example:
```bash
git commit -m "feat: add support for group chats

- Add GroupMessage handler
- Update message routing logic
- Add tests for group messages"
```

### 5. Submit Pull Request

- Provide a clear description of the changes
- Reference any related issues
- Ensure all checks pass

## Code Style

### TypeScript

- Use strict TypeScript (`strict: true`)
- Prefer `interface` over `type` for object shapes
- Use explicit return types for public functions
- Avoid `any` type

### Formatting

- 2 spaces for indentation
- Single quotes for strings
- Semicolons required
- Max line length: 100 characters

### Naming Conventions

- `PascalCase` for types, interfaces, enums, classes
- `camelCase` for variables, functions, methods
- `UPPER_SNAKE_CASE` for constants
- `kebab-case` for file names

## Testing

### Manual Testing

```bash
# Test authentication flow
bun run setup

# Monitor status
bun run status --watch

# Test with NullClaw
nullclaw channel start wechat_ilink
```

### Testing Checklist

- [ ] QR code login works
- [ ] Session resume works
- [ ] Message sending works
- [ ] Message receiving works
- [ ] Typing indicators work
- [ ] Health reporting is accurate
- [ ] Error handling works
- [ ] Session expiry is handled

## Documentation

### Code Documentation

- Use JSDoc for public APIs
- Comment complex logic
- Keep comments up-to-date

Example:
```typescript
/**
 * Starts the authentication flow.
 * 
 * This function checks for saved credentials and either resumes
 * the session or initiates a new QR code login flow.
 * 
 * @returns Promise that resolves when authentication completes
 * @throws Error if authentication fails
 */
async function startAuthenticationFlow(): Promise<void> {
  // ...
}
```

### Documentation Files

When adding features, update:
- `README.md` - Main documentation
- `README.zh.md` - Chinese documentation
- `docs/ARCHITECTURE.md` - If changing architecture
- `docs/QUICKSTART.md` - If affecting setup
- `docs/TROUBLESHOOTING.md` - If adding new error scenarios
- `CHANGELOG.md` - For release notes

## Architecture Guidelines

### Adding New Features

1. **State Management**
   - Update `PluginState` enum if adding new states
   - Update state transitions in Authentication Manager

2. **RPC Methods**
   - Add handler in `handleRequest` switch statement
   - Validate parameters
   - Return appropriate responses

3. **Notifications**
   - Use `sendNotification` for async events
   - Follow naming convention: `snake_case`

4. **Error Handling**
   - Use `setErrorState` for fatal errors
   - Log warnings to stderr for non-fatal issues
   - Return proper JSON-RPC error codes

## Release Process

### Version Bumping

We follow [Semantic Versioning](https://semver.org/):

- `MAJOR` - Breaking changes
- `MINOR` - New features (backward compatible)
- `PATCH` - Bug fixes

### Release Checklist

1. Update version in `package.json`
2. Update version in `src/index.ts`
3. Update `CHANGELOG.md`
4. Run full test suite
5. Build and verify
6. Create git tag
7. Push to repository

## Getting Help

- Read the [documentation](./docs/)
- Check [existing issues](../../issues)
- Ask in discussions

## Code of Conduct

- Be respectful and inclusive
- Provide constructive feedback
- Focus on what's best for the community

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
