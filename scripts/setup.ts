#!/usr/bin/env node
/**
 * Interactive Setup Script for WeChat iLink Channel
 * 
 * Usage:
 *   bun run setup
 *   npm run setup
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as readline from "node:readline";

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

function question(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      resolve(answer.trim());
    });
  });
}

function questionYN(prompt: string, defaultValue = false): Promise<boolean> {
  const suffix = defaultValue ? " [Y/n]: " : " [y/N]: ";
  return new Promise((resolve) => {
    rl.question(prompt + suffix, (answer) => {
      if (!answer) {
        resolve(defaultValue);
        return;
      }
      resolve(answer.toLowerCase() === "y" || answer.toLowerCase() === "yes");
    });
  });
}

// Colors for terminal output
const colors = {
  reset: "\x1b[0m",
  bright: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
};

function printHeader(text: string) {
  console.log("\n" + colors.cyan + "═".repeat(60) + colors.reset);
  console.log(colors.bright + colors.cyan + "  " + text + colors.reset);
  console.log(colors.cyan + "═".repeat(60) + colors.reset + "\n");
}

function printSuccess(text: string) {
  console.log(colors.green + "✓ " + text + colors.reset);
}

function printError(text: string) {
  console.log(colors.red + "✗ " + text + colors.reset);
}

function printWarning(text: string) {
  console.log(colors.yellow + "⚠ " + text + colors.reset);
}

function printInfo(text: string) {
  console.log(colors.dim + "  " + text + colors.reset);
}

// Check prerequisites
async function checkPrerequisites(): Promise<boolean> {
  printHeader("Step 1: Checking Prerequisites");

  let allPassed = true;

  // Check Node.js version
  const nodeVersion = process.version;
  const majorVersion = parseInt(nodeVersion.slice(1).split(".")[0]);
  if (majorVersion >= 20) {
    printSuccess(`Node.js version: ${nodeVersion}`);
  } else {
    printError(`Node.js version: ${nodeVersion} (requires >= 20)`);
    allPassed = false;
  }

  // Check if dist exists
  const distPath = path.join(process.cwd(), "dist", "index.mjs");
  if (fs.existsSync(distPath)) {
    printSuccess("Build output exists: dist/index.mjs");
  } else {
    printError("Build output not found: dist/index.mjs");
    printInfo("Please run: bun run build");
    allPassed = false;
  }

  // Check NullClaw config directory
  const nullclawDir = path.join(os.homedir(), ".nullclaw");
  if (fs.existsSync(nullclawDir)) {
    printSuccess(`NullClaw directory exists: ${nullclawDir}`);
  } else {
    printWarning(`NullClaw directory not found: ${nullclawDir}`);
    printInfo("Creating directory...");
    fs.mkdirSync(nullclawDir, { recursive: true });
    printSuccess(`Created: ${nullclawDir}`);
  }

  return allPassed;
}

// Generate configuration
async function generateConfig(): Promise<void> {
  printHeader("Step 2: Configuration");

  // Get plugin path - use relative path from home for portability
  const pluginPath = path.join(process.cwd(), "dist", "index.mjs");
  
  console.log("Plugin path: " + colors.cyan + pluginPath + colors.reset);
  console.log(colors.dim + "(This will be saved as absolute path in config)" + colors.reset + "\n");

  // Account settings
  // accounts key in config (e.g., "wechat")
  const accountKey = await question("Account key in config [wechat]: ");
  const finalAccountKey = accountKey || "wechat";

  // runtime_name for routing
  const runtimeName = await question("Runtime name [wechat_ilink]: ");
  const finalRuntimeName = runtimeName || "wechat_ilink";

  // plugin config account_id (used for state directory)
  const pluginAccountId = await question("Plugin account_id (for state dir) []: ");
  const finalPluginAccountId = pluginAccountId || "";

  // Transport settings
  console.log("\n" + colors.bright + "Transport Settings:" + colors.reset);
  
  // Detect available runtime
  const hasBun = process.execPath.includes("bun");
  const defaultRuntime = hasBun ? "bun" : "node";
  
  console.log(`Detected runtime: ${colors.cyan}${defaultRuntime}${colors.reset}`);
  
  const useSource = await questionYN("Run from TypeScript source (src/index.ts) instead of built file?", hasBun);
  
  let command: string;
  let args: string[];
  
  if (useSource) {
    command = defaultRuntime;
    args = [path.join(process.cwd(), "src", "index.ts")];
    if (hasBun) {
      args = ["run", ...args];
    }
    printInfo("Will run from source (good for development)");
  } else {
    const useBunRuntime = await questionYN("Use bun instead of node?", hasBun);
    command = useBunRuntime ? "bun" : "node";
    args = [path.join(process.cwd(), "dist", "index.mjs")];
    printInfo("Will run from built file (good for production)");
  }

  const timeout = await question("Host timeout (ms) [10000]: ");
  const finalTimeout = timeout ? parseInt(timeout) : 10000;

  // Plugin settings
  console.log("\n" + colors.bright + "Plugin Settings:" + colors.reset);

  const allowFrom = await question("Allow from (comma-separated, * for all) [*]: ");
  const finalAllowFrom = allowFrom
    ? allowFrom.split(",").map((s) => s.trim())
    : ["*"];

  const qrTimeout = await question("QR code timeout (ms) [480000]: ");
  const finalQrTimeout = qrTimeout ? parseInt(qrTimeout) : 480000;

  // Generate config - matching the actual config structure
  const config = {
    channels: {
      external: {
        accounts: {
          [finalAccountKey]: {
            runtime_name: finalRuntimeName,
            transport: {
              command,
              args,
              timeout_ms: finalTimeout,
            },
            config: {
              timeout_ms: finalQrTimeout,
              bot_type: "3",
              max_refreshes: 3,
              base_url: "https://ilinkai.weixin.qq.com",
              allow_from: finalAllowFrom,
              account_id: finalPluginAccountId,
            },
          },
        },
      },
    },
  };

  // Display config
  console.log("\n" + colors.bright + "Generated Configuration:" + colors.reset);
  console.log(colors.cyan + JSON.stringify(config, null, 2) + colors.reset);

  // Save config
  const save = await questionYN("\nSave this configuration?", true);
  if (save) {
    const configPath = path.join(os.homedir(), ".nullclaw", "config.json");

    // Check if config already exists
    let existingConfig: any = {};
    if (fs.existsSync(configPath)) {
      printWarning("Configuration file already exists!");
      const overwrite = await questionYN("Merge with existing config?", true);
      if (overwrite) {
        try {
          existingConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
        } catch {
          printError("Failed to parse existing config, will overwrite");
        }
      }
    }

    // Merge configs safely
    const mergedConfig = {
      ...existingConfig,
      channels: {
        ...existingConfig.channels,
        external: {
          ...existingConfig.channels?.external,
          accounts: {
            ...existingConfig.channels?.external?.accounts,
            ...config.channels.external.accounts,
          },
        },
      },
    };

    // Ensure directory exists
    fs.mkdirSync(path.dirname(configPath), { recursive: true });

    // Write config
    fs.writeFileSync(configPath, JSON.stringify(mergedConfig, null, 2));
    printSuccess(`Configuration saved to: ${configPath}`);
    printInfo(`You can edit it manually if needed`);
  } else {
    printInfo("Configuration not saved");
  }
}

// Show next steps
async function showNextSteps(): Promise<void> {
  printHeader("Setup Complete!");
  
  console.log("Next steps:\n");
  console.log("  1. " + colors.bright + "Start NullClaw gateway" + colors.reset);
  console.log("     nullclaw gateway\n");
  console.log("  2. " + colors.bright + "Start the channel" + colors.reset);
  console.log("     nullclaw channel start wechat_ilink\n");
  console.log("  3. " + colors.bright + "Check status" + colors.reset);
  console.log("     bun run status\n");
  console.log("  4. " + colors.bright + "Scan the QR code with WeChat" + colors.reset);
  console.log("     (check the terminal output or run 'bun run status')\n");

  console.log(colors.dim + "For help, see:" + colors.reset);
  console.log(colors.cyan + "  - README.md" + colors.reset);
  console.log(colors.cyan + "  - docs/QUICKSTART.md" + colors.reset);
  console.log(colors.cyan + "  - docs/TROUBLESHOOTING.md" + colors.reset);
  console.log();
}

// Main function
async function main(): Promise<void> {
  console.log(
    colors.bright +
      colors.cyan +
      "\n  WeChat iLink Channel - Interactive Setup\n" +
      colors.reset
  );
  console.log(colors.dim + "  Version 0.2.0\n" + colors.reset);

  try {
    // Check prerequisites
    const prereqsOk = await checkPrerequisites();
    if (!prereqsOk) {
      const continueAnyway = await questionYN(
        "\nSome prerequisites failed. Continue anyway?",
        false
      );
      if (!continueAnyway) {
        console.log("\nSetup cancelled.");
        process.exit(1);
      }
    }

    // Generate config
    await generateConfig();

    // Show next steps
    await showNextSteps();

  } catch (error) {
    printError(`Setup failed: ${error}`);
    process.exit(1);
  } finally {
    rl.close();
  }
}

main();
