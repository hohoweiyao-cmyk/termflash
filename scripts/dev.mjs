import { spawn } from "node:child_process";
import { parseArgs } from "node:util";

const viteArgs = process.argv.slice(2);
const { values } = parseArgs({
  args: viteArgs,
  options: { port: { type: "string" } },
  allowPositionals: true,
  strict: false,
});
const webPort = values.port || "5197";
const children = [
  spawn(process.execPath, ["--watch", "server/index.mjs"], {
    stdio: "inherit",
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "5198",
      APP_ORIGIN: process.env.APP_ORIGIN || `http://127.0.0.1:${webPort}`,
    },
  }),
  spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--host",
      "127.0.0.1",
      "--port",
      "5197",
      "--strictPort",
      ...viteArgs,
    ],
    { stdio: "inherit" },
  ),
];
let closing = false;
const close = () => {
  if (closing) return;
  closing = true;
  children.forEach((x) => x.kill());
};
process.on("SIGINT", close);
process.on("SIGTERM", close);
children.forEach((x) =>
  x.on("exit", (code) => {
    close();
    process.exitCode = code || 0;
  }),
);
