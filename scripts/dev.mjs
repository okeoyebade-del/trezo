// Runs the API, worker and web app together. Ctrl+C stops all three.
import { spawn } from "node:child_process";
process.loadEnvFile(".env");
const { NODE_ENV, PORT, ...rest } = process.env;
const start = (name, cmd, args, cwd, env) => {
  const child = spawn(cmd, args, { cwd, env: { ...rest, ...env }, stdio: ["ignore", "inherit", "inherit"] });
  child.on("exit", (code) => { if (!stopping) { console.error(`${name} stopped (${code})`); stop(1); } });
  return child;
};
let stopping = false;
const children = [
  start("api", process.execPath, ["dist/main.js"], "apps/api", { PORT: PORT ?? "4000" }),
  start("worker", process.execPath, ["dist/worker.js"], "apps/api", {}),
  start("web", "node_modules/.bin/next", ["dev", "-p", "3000"], "apps/web", {}),
];
function stop(code) { stopping = true; for (const c of children) c.kill("SIGTERM"); setTimeout(() => process.exit(code), 1500); }
process.on("SIGINT", () => stop(0)); process.on("SIGTERM", () => stop(0));
console.log("Trezo: http://localhost:3000");
