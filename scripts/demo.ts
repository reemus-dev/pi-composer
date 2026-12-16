import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, realpathSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {parseArgs} from "node:util";

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  throw new Error("Run the demo in an interactive terminal.");
}

const {
  values: {light},
} = parseArgs({options: {light: {type: "boolean"}}});

const project = resolve(import.meta.dirname, "..");
const home = realpathSync(mkdtempSync(join(tmpdir(), "pi-input-editor-")));
const agent = join(home, "agent");
mkdirSync(agent);
writeFileSync(
  join(agent, "settings.json"),
  JSON.stringify({
    tuiMode: "fullscreen",
    theme: light ? "light" : "dark",
    quietStartup: true,
  }),
);

const result = spawnSync(
  process.execPath,
  [
    join(project, "node_modules/.bin/pi"),
    "--offline",
    "--no-extensions",
    "--no-skills",
    "--no-mcp",
    "--no-context-files",
    "--no-prompt-templates",
    "--no-themes",
    "--no-approve",
    "-e",
    project,
  ],
  {
    cwd: home,
    stdio: "inherit",
    env: {
      HOME: home,
      PI_CODING_AGENT_DIR: agent,
      PI_OFFLINE: "1",
      PATH: process.env.PATH,
      TERM: process.env.TERM,
      TERM_PROGRAM: process.env.TERM_PROGRAM,
      LANG: process.env.LANG,
      COLORTERM: process.env.COLORTERM,
    },
  },
);
if (result.error) {
  throw result.error;
}
process.exitCode = result.status ?? 1;
