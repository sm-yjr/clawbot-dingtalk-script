export type OS = "macos" | "linux";

export function detectOS(): OS {
  if (process.platform === "darwin") return "macos";
  return "linux";
}

export function isPromptable(noPrompt: boolean): boolean {
  if (noPrompt) return false;
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

