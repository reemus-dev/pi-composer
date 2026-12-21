/**
 * Regenerates the README image. Runs the demo in xterm.js inside a headless
 * browser, writes a draft the way a person would, then labels the result.
 */
import {spawn} from "node:child_process";
import {mkdtempDisposable, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {type Browser, chromium, type Page} from "playwright-core";
import type * as ImageAddonModule from "@xterm/addon-image";
import type * as XtermModule from "@xterm/xterm";
import {annotate, type Cells} from "./annotate.ts";
import {dashboard, DASHBOARD_SIZE} from "./dashboard.ts";

declare global {
  // Globals of the browser page.
  var Terminal: typeof XtermModule.Terminal;
  var ImageAddon: typeof ImageAddonModule;
  var terminal: XtermModule.Terminal;
  var images: ImageAddonModule.ImageAddon;
  var sendInput: (data: string) => Promise<void>;
}

const OUTPUT = resolve(import.meta.dirname, "../../assets/composer.png");
const COLUMNS = 74;
const ROWS = 40;

const TERMINAL_OPTIONS = {
  cols: COLUMNS,
  rows: ROWS,
  fontFamily: "Roboto Mono RF",
  fontSize: 35,
  lineHeight: 1.14,
  scrollback: 0,
  allowProposedApi: true,
  // Pi asks for these to size images.
  windowOptions: {getCellSizePixels: true, getWinSizePixels: true},
  theme: {
    background: "#101010",
    foreground: "#faf9f6",
    black: "#3d3d3d",
    red: "#ff7178",
    green: "#70cd82",
    yellow: "#f6c260",
    blue: "#65b3f6",
    magenta: "#e090e4",
    cyan: "#23d8dc",
    white: "#e7e3e0",
    brightBlack: "#a09c96",
    brightRed: "#ff989a",
    brightGreen: "#97e79b",
    brightYellow: "#ffdf90",
    brightBlue: "#8dcaff",
    brightMagenta: "#f8b7ff",
    brightCyan: "#6ceef1",
    brightWhite: "#fffdf8",
  },
};

// ─── Terminal ───

async function openTerminal(page: Page) {
  const xterm = join(import.meta.dirname, "node_modules/@xterm");
  await page.setViewportSize({width: 2200, height: 2200});
  await page.setContent(`<div id="terminal"></div>`);
  await page.addStyleTag({path: join(xterm, "xterm/css/xterm.css")});
  await page.addScriptTag({path: join(xterm, "xterm/lib/xterm.js")});
  await page.addScriptTag({
    path: join(xterm, "addon-image/lib/addon-image.js"),
  });

  // An installed font measures the same whatever its fallback.
  const missing = await page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d");
    const width = (font: string) => {
      if (!context) throw new Error("Canvas is unavailable.");
      context.font = `40px ${font}`;
      return context.measureText("Pi Composer").width;
    };
    return ["Inter", "Roboto Mono RF"].filter(
      (font) => width(`"${font}", serif`) !== width(`"${font}", monospace`),
    );
  });
  if (missing.length > 0) {
    throw new Error(`Install these fonts first: ${missing.join(", ")}`);
  }

  // `script` gives the demo a real terminal. It rejects the socket Node uses
  // for stdin, so `cat` passes the input through a pipe.
  const demo = spawn(
    "sh",
    [
      "-c",
      'cat | script -q /dev/null "$@"',
      "sh",
      "sh",
      "-c",
      `stty rows ${ROWS} cols ${COLUMNS} && exec "$@"`,
      "sh",
      process.execPath,
      resolve(import.meta.dirname, "../demo.ts"),
      "--theme",
      join(import.meta.dirname, "theme.json"),
    ],
    {
      detached: true,
      stdio: ["pipe", "pipe", "inherit"],
      env: {
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        LANG: "en_US.UTF-8",
        // Pi picks its image protocol from the terminal's name.
        TERM_PROGRAM: "kitty",
        PI_NERD_FONTS: "1",
      },
    },
  );
  // The demo leads its own process group, so stop the whole group.
  const stop = () => {
    if (demo.pid !== undefined) process.kill(-demo.pid);
  };
  process.once("exit", stop);

  const send = (data: string) => {
    demo.stdin.write(data);
  };
  await page.exposeFunction("sendInput", send);
  await page.evaluate((options) => {
    const container = document.querySelector<HTMLElement>("#terminal");
    if (!container) throw new Error("The page has no terminal container.");

    globalThis.terminal = new Terminal(options);
    globalThis.images = new ImageAddon.ImageAddon();
    terminal.loadAddon(images);
    terminal.open(container);
    terminal.onData((data) => void sendInput(data));
  }, TERMINAL_OPTIONS);

  let drawn = Promise.resolve();
  demo.stdout.on("data", (output: Buffer) => {
    drawn = drawn.then(() =>
      page.evaluate(
        (base64) =>
          new Promise<void>((done) => {
            terminal.write(Uint8Array.fromBase64(base64), done);
          }),
        output.toString("base64"),
      ),
    );
  });

  /** One character per cell, so string positions are columns. */
  const readScreen = async () => {
    await drawn;
    return page.evaluate(() => {
      const buffer = terminal.buffer.active;
      return Array.from({length: terminal.rows}, (_row, y) =>
        Array.from({length: terminal.cols}, (_column, x) => {
          const text = buffer.getLine(y)?.getCell(x)?.getChars() || " ";
          return text.length === 1 ? text : "\uFFFD";
        }).join(""),
      );
    });
  };

  const waitFor = async <T>(
    what: string,
    check: (screen: string[]) => T | undefined | Promise<T | undefined>,
  ) => {
    const deadline = performance.now() + 10_000;
    for (;;) {
      const screen = await readScreen();
      const result = await check(screen);
      if (result !== undefined) return result;
      if (performance.now() > deadline) {
        throw new Error(`Timed out: ${what}\n${screen.join("\n")}`);
      }
      await page.waitForTimeout(50);
    }
  };

  return {
    send,
    waitFor,
    async [Symbol.asyncDispose]() {
      process.off("exit", stop);
      stop();
      demo.stdout.destroy();
      await drawn;
    },
  };
}

// ─── Screen ───

function find(screen: string[], pattern: RegExp, from = 0): Cells | undefined {
  for (const [y, row] of screen.entries()) {
    const match = y >= from ? pattern.exec(row) : null;
    if (match) return {x: match.index, y, width: match[0].length};
  }
}

const RULE = /─{20}/u;
const CURRENT_IMAGE = /\[\S 1\]/u;
const NEW_IMAGE = /\[\S 2\]/u;
const PASTE = /\[\S \+42 lines\]/u;
const SELECTION = /compare your result with \[\S 2\]/u;

/** The cells the image preview covers above its caption. */
function previewSize(page: Page, caption: number) {
  return page.evaluate((bottom) => {
    let rows = 0;
    while (images.getImageAtBufferCell(0, bottom - rows - 1)) rows++;
    let columns = 0;
    while (images.getImageAtBufferCell(columns, bottom - 1)) columns++;
    return rows > 0 ? {columns, rows} : undefined;
  }, caption);
}

function isSelected(page: Page, {x, y, width}: Cells) {
  return page.evaluate(
    ({start, end, row}) => {
      const line = terminal.buffer.active.getLine(row);
      const color = (column: number) => {
        const cell = line?.getCell(column);
        return `${cell?.isInverse()} ${cell?.getBgColor()}`;
      };
      return color(start) !== color(0) && color(end) !== color(end + 1);
    },
    {start: x, end: x + width - 1, row: y},
  );
}

// ─── Scene ───

async function writeDraft(
  browser: Browser,
  page: Page,
  {send, waitFor}: Awaited<ReturnType<typeof openTerminal>>,
  directory: string,
) {
  const attach = async (name: string, design: "current" | "redesign") => {
    const path = join(directory, name);
    const sample = await browser.newPage({viewport: DASHBOARD_SIZE});
    await sample.setContent(dashboard(design));
    await sample.screenshot({path});
    await sample.close();
    return path;
  };
  const [current, redesign] = await Promise.all([
    attach("dashboard-current.png", "current"),
    attach("dashboard-new.png", "redesign"),
  ]);
  const feedback = Array.from(
    {length: 42},
    (_, index) => `${index + 1}. The chart is hard to read on small screens.`,
  ).join("\n");

  await waitFor("Composer to start", (screen) => find(screen, RULE));

  const steps = [
    ["Here's the current dashboard ", current, /dashboard \[\S 1\]/u],
    [" and the new design ", redesign, /design \[\S 2\]/u],
    ["\n\nCustomer feedback so far: ", feedback, PASTE],
    [
      "\n\nBuild the new version, but keep the metrics from ",
      current,
      /from \[\S 1\]/u,
    ],
    ["\n\nThen compare your result with ", redesign, SELECTION],
  ] as const;
  for (const [text, pasted, expected] of steps) {
    // Shift+Enter in the Kitty keyboard protocol.
    send(text.replaceAll("\n", "\u001B[13;2u"));
    send(`\u001B[200~${pasted}\u001B[201~`);
    await waitFor(`${expected}`, (screen) => find(screen, expected));
  }

  const mouse = (button: number, x: number, y: number, end: "M" | "m") => {
    send(`\u001B[<${button};${x + 1};${y + 1}${end}`);
  };

  const image = await waitFor("the image", (screen) => find(screen, NEW_IMAGE));
  mouse(0, image.x + 1, image.y, "M");
  mouse(0, image.x + 1, image.y, "m");
  const preview = await waitFor("the image preview", (screen) => {
    const caption = find(screen, /^Image 2/u);
    return caption && previewSize(page, caption.y);
  });

  // Never release this drag: Composer would copy to the real clipboard.
  const selection = await waitFor("the last line", (screen) =>
    find(screen, SELECTION),
  );
  mouse(0, selection.x, selection.y, "M");
  mouse(32, selection.x + selection.width - 1, selection.y, "M");
  const screen = await waitFor("the selection", async (rows) =>
    (await isSelected(page, selection)) ? rows : undefined,
  );

  return {preview, screen};
}

function required<T>(value: T | undefined, what: string) {
  if (value === undefined) throw new Error(`${what} isn't on screen.`);
  return value;
}

async function capture(browser: Browser, directory: string) {
  const page = await browser.newPage();
  await using demo = await openTerminal(page);
  const {preview, screen} = await writeDraft(browser, page, demo, directory);

  // Crop from the preview to the bottom border, without Pi's own footer.
  const caption = required(find(screen, /^Image 2/u), "The caption").y;
  const first = caption - preview.rows;
  const last = screen.findLastIndex((row) => RULE.test(row));
  const rows = screen.slice(first, last + 1);

  const box = required(
    (await page.locator(".xterm-screen").boundingBox()) ?? undefined,
    "The terminal",
  );
  const cell = {width: box.width / COLUMNS, height: box.height / ROWS};
  const clip = {
    x: box.x,
    y: box.y + first * cell.height,
    width: box.width,
    height: rows.length * cell.height,
  };

  const border = required(find(rows, RULE), "The top border").y;
  const [undo, stash, history] = Array.from(
    required(rows[border], "The top border").matchAll(/[^\s─]/gu),
    ({index}): Cells => ({x: index, y: border, width: 1}),
  );
  const image = required(find(rows, NEW_IMAGE), "The new image");

  return {
    png: await page.screenshot({clip}),
    width: clip.width,
    height: clip.height,
    cell,
    preview,
    image,
    paste: required(find(rows, PASTE), "The paste"),
    reused: required(
      find(rows, CURRENT_IMAGE, image.y + 1),
      "The reused image",
    ),
    selection: required(find(rows, SELECTION), "The selection"),
    toolbar: {
      undo: required(undo, "Undo"),
      stash: required(stash, "Stash"),
      history: required(history, "History"),
    },
  };
}

await using directory = await mkdtempDisposable(
  join(tmpdir(), "composer-screenshot-"),
);
await using browser = await chromium.launch();
const page = await browser.newPage();
await writeFile(
  OUTPUT,
  await annotate(page, await capture(browser, directory.path)),
);
