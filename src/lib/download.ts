import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { which } from "./which.js";

export async function downloadToFile(url: string, dest: string, timeoutMs = 10000): Promise<void> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok || !res.body) throw new Error(`fetch failed: ${res.status}`);
    await fs.mkdir(path.dirname(dest), { recursive: true }).catch(() => {});
    const fileStream = createWriteStream(dest);
    await pipeline(res.body, fileStream);
    return;
  } catch {
    // fall through to curl/wget
  } finally {
    clearTimeout(id);
  }

  const curl = await which("curl");
  if (curl) {
    await runCmd(curl, ["-fsSL", "-o", dest, url]);
    return;
  }
  const wget = await which("wget");
  if (wget) {
    await runCmd(wget, ["-qO", dest, url]);
    return;
  }
  throw new Error("No downloader available (fetch/curl/wget)");
}

async function runCmd(cmd: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "ignore" });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exit ${code}`));
    });
  });
}
