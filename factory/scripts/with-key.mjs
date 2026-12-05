// Run a command with ANTHROPIC_API_KEY loaded from KEY_ENV_FILE into its environment (never printed or written).
// Next.js re-exports node flags through NODE_OPTIONS, where --env-file is not allowed, so load the file here instead.
import { spawn } from "node:child_process";
const file = process.env.KEY_ENV_FILE;
if (!file) { console.error("Set KEY_ENV_FILE"); process.exit(2); }
delete process.env.ANTHROPIC_API_KEY; // an empty exported value would otherwise win
process.loadEnvFile(file);
const [cmd, ...args] = process.argv.slice(2);
const child = spawn(cmd, args, { stdio: "inherit", env: process.env });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 1));
