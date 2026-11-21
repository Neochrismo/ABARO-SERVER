import { readFileSync, existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateDeployment } from "./deployment-config.js";

export function prismaCliPath() {
  const directory = resolve(
    fileURLToPath(new URL("../../node_modules/prisma/", import.meta.url)),
  );
  const manifest = JSON.parse(
    readFileSync(resolve(directory, "package.json"), "utf8"),
  );
  const executable =
    typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.prisma;
  if (!executable)
    throw new Error("The installed Prisma package has no CLI executable.");
  const filename = resolve(directory, executable);
  if (!filename.startsWith(directory + sep) || !existsSync(filename)) {
    throw new Error(
      "The installed Prisma CLI executable is missing. Run npm ci first.",
    );
  }
  return filename;
}

export function assertFreeStaging(env = process.env) {
  validateDeployment(env);
  const project = env.SUPABASE_PROJECT_REF || "eeyuuozolfkioirdmiyu";
  let connection;
  try {
    connection = new URL(env.DATABASE_URL);
  } catch {
    throw new Error("Set the isolated staging DATABASE_URL.");
  }
  const username = decodeURIComponent(connection.username);
  const direct =
    connection.hostname === `db.${project}.supabase.co` &&
    username === "postgres";
  const pooled =
    connection.hostname.endsWith(".pooler.supabase.com") &&
    username === `postgres.${project}`;
  if (
    !/^[a-z]{20}$/.test(project) ||
    env.NODE_ENV !== "production" ||
    env.DEPLOYMENT_ENV !== "staging" ||
    !["s3", "split"].includes(env.STORAGE_DRIVER) ||
    !(direct || pooled)
  ) {
    throw new Error(
      "Free staging must use the selected isolated Supabase project and persistent cloud storage.",
    );
  }
}
