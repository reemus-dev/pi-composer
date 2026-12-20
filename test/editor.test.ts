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

// Pi exports only the type. Exercise its real default bindings without starting a terminal.
const bindings = pathToFileURL(
  join(getPackageDir(), "dist/core/keybindings.js"),
);
const module: unknown = await import(bindings.href);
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

await test("session recall keeps failed prompts and commands but not the text Pi replays on startup", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const create = await editorFactory(dir.path);
  const editor = create();
  editor.onSubmit = (text) => {
    assert.equal(editor.getExpandedText(), "");
    editor.addToHistory(text);
  };
  const attempts = ["first", "/skill:inspect second", "!echo third"];
  for (const text of attempts) {
    editor.setText(text);
    editor.handleInput("\r");
  }
  editor.addToHistory("!not a submitted command");
  for (const text of attempts.toReversed()) {
    editor.handleInput("\u001B[A");
    await setImmediate();
    assert.equal(editor.getText(), text);
  }
  editor.close();
});

await test("reloading preserves a stash and Pi's pending receipt, then Undo cannot erase the withdrawn queue", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const create = await editorFactory(dir.path);
  const keys = new Keys({"composer.stash": "alt+s"});
  const editor = create(keys);
  const path = join(dir.path, "a.png");
  const data =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await writeFile(path, data, "base64");
  const image = {type: "image", data, mimeType: "image/png", path} as const;
  editor.setText("aside");
  editor.handleInput("\u001Bs");
  const queue = editor.submissions;
  const raw = queue.submit(
    await queue.prepare(["check ", image]),
    true,
    (text) => text,
  );
  editor.setText("draft");
  const next = create(keys);
  next.setText(editor.getExpandedText());
  next.inherit(editor.handoff(), true);
  editor.close();
  next.setText(`${raw}\n\n${next.getExpandedText()}`);
  next.handleInput("\u001B[45;5u");
  next.handleInput("\u001Bs");
  assert.deepEqual(next.handoff().current.draft, [
    "check ",
    image,
    "\n\ndraft\n\naside",
  ]);
  next.close();
});
