import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

const targets = [
  { name: "api", args: ["run", "dev", "-w", "@surveypad/api"] },
  { name: "web", args: ["run", "dev", "-w", "@surveypad/web"] },
];

const children = targets.map(({ name, args }) => {
  const child = spawn(npm, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  child.on("exit", (code) => {
    if (code && code !== 0) console.error(`[${name}] exited with ${code}`);
  });
  return child;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    for (const c of children) c.kill();
    process.exit(0);
  });
}
