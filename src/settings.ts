import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {getAgentDir} from "@earendil-works/pi-coding-agent";
import type {IconStyle} from "./icons.js";

const FILE = "pi-composer.json";
const KEY = "icons.style";
export type Scope = "global" | "project";

function read(path: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new TypeError("Expected a JSON object");
  }
  return {...data};
}

export function settings(cwd: string, report: (message: string) => void) {
  const paths = {
    global: join(getAgentDir(), FILE),
    project: join(cwd, ".pi", FILE),
  };
  const warnings = new Set<string>();
  function warn(message: string) {
    if (!warnings.has(message)) report(message);
    warnings.add(message);
  }

  function style(value: unknown, source: string): IconStyle | undefined {
    if (value === "unicode" || value === "nerd") return value;
    if (value !== undefined) {
      warn(`Ignoring ${KEY} in ${source}: expected "unicode" or "nerd".`);
    }
  }

  function load(path: string) {
    try {
      return style(read(path)[KEY], path);
    } catch (error) {
      warn(`Ignoring ${path}: ${String(error)}`);
    }
  }

  function resolve() {
    const fallback: IconStyle =
      process.env.PI_NERD_FONTS === "1" ? "nerd" : "unicode";
    const global = load(paths.global) ?? fallback;
    const override = load(paths.project);
    const project = override ?? global;
    const environment = style(
      process.env.PI_COMPOSER_ICONS_STYLE?.trim(),
      "PI_COMPOSER_ICONS_STYLE",
    );
    return {
      fallback,
      global,
      override,
      project,
      environment,
      effective: environment ?? project,
    };
  }

  const current = {
    ...resolve(),
    save(scope: Scope, value?: IconStyle) {
      const path = paths[scope];
      const data = read(path);
      if (value !== undefined || Object.hasOwn(data, KEY)) {
        if (value === undefined) delete data[KEY];
        else data[KEY] = value;
        mkdirSync(dirname(path), {recursive: true});
        writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
      }
      Object.assign(current, resolve());
    },
  };
  return current;
}
