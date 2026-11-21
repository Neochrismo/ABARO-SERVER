import "dotenv/config";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  assertFreeStaging,
  prismaCliPath,
} from "../src/lib/staging-startup.js";

// Free Render instances do not have the paid pre-deploy hook. This entry point
// is restricted to the isolated staging project before it can apply migrations.
assertFreeStaging();

async function run(filename, args = []) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [filename, ...args], {
      stdio: "inherit",
      env: process.env,
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else
        reject(
          new Error("Staging preparation failed; the API was not started."),
        );
    });
  });
}

await run(prismaCliPath(), ["db", "migrate", "--to", "@contract"]);
await run(fileURLToPath(new URL("./seed-catalogue.js", import.meta.url)), [
  "--apply",
]);
await import("../server.js");
