import {spawnSync} from "node:child_process";
import {mkdirSync, mkdtempSync, realpathSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join, resolve} from "node:path";
import {parseArgs} from "node:util";

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  throw new Error("Run the demo in an interactive terminal.");
}

const {
  values: {light, theme, sample, extension},
} = parseArgs({
  options: {
    light: {type: "boolean"},
    theme: {type: "string"},
    sample: {type: "boolean"},
    extension: {type: "string", multiple: true, default: []},
  },
});

let themeName = light ? "light" : "dark";
// Pi expects a theme file to carry its theme's name.
if (theme) themeName = basename(theme, ".json");

const project = resolve(import.meta.dirname, "..");
const home = realpathSync(mkdtempSync(join(tmpdir(), "pi-composer-")));
const agent = join(home, "agent");
mkdirSync(agent);
writeFileSync(
  join(agent, "settings.json"),
  JSON.stringify({
    tuiMode: "fullscreen",
    theme: themeName,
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
    ...(theme ? ["--theme", resolve(theme)] : []),
    "--no-approve",
    "-e",
    project,
    ...(sample
      ? [
          "--no-tools",
          "-e",
          join(import.meta.dirname, "sample.ts"),
          "--model",
          "faux/faux-1",
        ]
      : []),
    ...extension.flatMap((path) => ["-e", resolve(path)]),
  ],
  {
    cwd: home,
    stdio: "inherit",
    env: {
      HOME: home,
      PI_CODING_AGENT_DIR: agent,
      PI_OFFLINE: "1",
      COMPOSER_DEMO: home,
      PI_NERD_FONTS: process.env.PI_NERD_FONTS,
      EDITOR: process.env.EDITOR,
      VISUAL: process.env.VISUAL,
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
