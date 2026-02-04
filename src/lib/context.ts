import type { ParsedArgs } from "./args.js";
import type { Logger } from "./logging.js";
import type { OS } from "./platform.js";
import type { MirrorResolution } from "./mirrors.js";

export interface CommandContext {
  env: NodeJS.ProcessEnv;
  args: ParsedArgs;
  logger: Logger;
  os: OS;
  mirrors: MirrorResolution;
  originalPath: string;
}

