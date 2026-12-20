import assert from "node:assert/strict";
import {mkdtempDisposable, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {setImmediate} from "node:timers/promises";
import {pathToFileURL} from "node:url";
import {
  createExtensionRuntime,
  ExtensionRunner,
  getPackageDir,
  getSelectListTheme,
  initTheme,
  type KeybindingsManager,
  ModelRegistry,
  ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import {ProcessTerminal, TuiAltScreen} from "@earendil-works/pi-tui";
import {Composer} from "../src/editor.js";

// Pi exports only the type, so load the class to test its real default keys.
const keybindingsUrl = pathToFileURL(
  join(getPackageDir(), "dist/core/keybindings.js"),
);
const module: unknown = await import(keybindingsUrl.href);

function hasKeys(
  value: unknown,
): value is {KeybindingsManager: typeof KeybindingsManager} {
  return (
    typeof value === "object" &&
    value !== null &&
    "KeybindingsManager" in value &&
    typeof value.KeybindingsManager === "function"
  );
}

assert.ok(hasKeys(module));
const Keys = module.KeybindingsManager;

// What a terminal sends for each key.
const ENTER = "\r";
const UP = "\u001B[A";
const ALT_S = "\u001Bs";
/** Character 45 (-) with modifier 5 (Ctrl), in the Kitty keyboard protocol. */
const CTRL_MINUS = "\u001B[45;5u";

async function editorFactory(cwd: string) {
  const models = await ModelRuntime.create({
    authPath: join(cwd, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const ctx = new ExtensionRunner(
    [],
    createExtensionRuntime(),
    cwd,
    SessionManager.inMemory(cwd),
    new ModelRegistry(models),
  ).createContext();

  initTheme("dark");
  const tui = new TuiAltScreen(new ProcessTerminal());

  return (keys = new Keys()) =>
    new Composer(
      tui,
      {borderColor: (s) => s, selectList: getSelectListTheme()},
      keys,
      ctx,
      () => [],
    );
}

await test("recall includes failed prompts and commands, but not text Pi replays on startup", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const createEditor = await editorFactory(dir.path);
  const editor = createEditor();

  // Nothing is recorded as sent, as when a prompt fails.
  editor.onSubmit = (text) => {
    assert.equal(editor.getExpandedText(), "");
    editor.addToHistory(text);
  };

  const submitted = ["first", "/skill:inspect second", "!echo third"];
  for (const text of submitted) {
    editor.setText(text);
    editor.handleInput(ENTER);
  }

  // Pi replays saved messages through the same method.
  editor.addToHistory("!not a submitted command");

  for (const text of submitted.toReversed()) {
    editor.handleInput(UP);
    await setImmediate();
    assert.equal(editor.getText(), text);
  }

  editor.close();
});

await test("reloading keeps the stash and queued images, and Undo can't discard a retrieved message", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const createEditor = await editorFactory(dir.path);
  const keys = new Keys({"composer.stash": "alt+s"});
  const editor = createEditor(keys);

  const path = join(dir.path, "a.png");
  const data =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await writeFile(path, data, "base64");
  const image = {type: "image", data, mimeType: "image/png", path} as const;

  editor.setText("aside");
  editor.handleInput(ALT_S);

  const queue = editor.submissions;
  const held = queue.submit(
    await queue.prepare(["check ", image]),
    true,
    (text) => text,
  );
  editor.setText("draft");

  // Pi copies the visible text to the new editor. Composer passes on the rest.
  const reloaded = createEditor(keys);
  reloaded.setText(editor.getExpandedText());
  reloaded.inherit(editor.handoff(), true);
  editor.close();

  // Pi retrieves its queue by putting the held text above the current draft.
  reloaded.setText(`${held}\n\n${reloaded.getExpandedText()}`);

  // Undo has nothing to do, because Pi no longer has the retrieved message.
  reloaded.handleInput(CTRL_MINUS);
  reloaded.handleInput(ALT_S);
  assert.deepEqual(reloaded.handoff().current.draft, [
    "check ",
    image,
    "\n\ndraft\n\naside",
  ]);

  reloaded.close();
});
