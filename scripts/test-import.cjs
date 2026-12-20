const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");

async function main() {
  const live = process.argv.includes("--deployed-assets");
  const origin = live
    ? "https://examvision.saimsandhu.me"
    : "http://127.0.0.1:3091";
  const env = { ...process.env, EXAMVISION_UI_ORIGIN: origin };
  let server;
  try {
    if (!live) {
      server = spawn(
        process.execPath,
        [
          require.resolve("next/dist/bin/next"),
          "start",
          "-H",
          "127.0.0.1",
          "-p",
          "3091",
        ],
        { stdio: "inherit", windowsHide: true, env },
      );
      for (let tries = 0; tries < 80; tries++) {
        if (server.exitCode !== null) throw Error("Test server stopped");
        try {
          const response = await fetch(origin, {
            signal: AbortSignal.timeout(2000),
          });
          if (response.ok) break;
        } catch {}
        if (tries === 79) throw Error("Run npm run build before browser tests");
        await wait(250);
      }
    }
    const child = spawn(
      process.execPath,
      ["--test", "--test-name-pattern=import workflow", ".import-test.cjs"],
      { stdio: "inherit", windowsHide: true, env },
    );
    process.exitCode = await new Promise((resolve) =>
      child.on("exit", (code) => resolve(code ?? 1)),
    );
  } finally {
    server?.kill();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
