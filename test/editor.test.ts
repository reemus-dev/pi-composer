import assert from "node:assert/strict";
import {mkdtempDisposable, unlink, writeFile} from "node:fs/promises";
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
import {
  CombinedAutocompleteProvider,
  ProcessTerminal,
  TuiAltScreen,
} from "@earendil-works/pi-tui";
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
const TAB = "\t";
const UP = "\u001B[A";
const ALT_SHIFT_UP = "\u001B[1;4A";
const ALT_S = "\u001Bs";
/** Character 45 (-) with modifier 5 (Ctrl), in the Kitty keyboard protocol. */
const CTRL_MINUS = "\u001B[45;5u";

async function editorFactory(
  cwd: string,
  session = SessionManager.inMemory(cwd),
) {
  const models = await ModelRuntime.create({
    authPath: join(cwd, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const ctx = new ExtensionRunner(
    [],
    createExtensionRuntime(),
    cwd,
    session,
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

await test("repeating a long paste expands only the last block and submits it once", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const createEditor = await editorFactory(dir.path);
  const editor = createEditor();
  const submitted: string[] = [];
  editor.onSubmit = (text) => {
    submitted.push(text);
  };

  const first = "a".repeat(1100);
  const second = "b".repeat(1200);
  const paste = (text: string) =>
    editor.handleInput(`\u001B[200~${text}\u001B[201~`);
  paste(first);
  const collapsed = editor.getText();
  assert.notEqual(collapsed, first);
  paste(second);
  assert.notEqual(editor.getText(), collapsed + second);
  paste(second);
  assert.equal(editor.getText(), collapsed + second);

  editor.handleInput("!");
  editor.handleInput(ENTER);
  assert.deepEqual(submitted, [first + second + "!"]);
  editor.close();
});

await test("undoing an appended stash lets the user restore it again after sending", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const createEditor = await editorFactory(dir.path);
  const editor = createEditor(new Keys({"composer.stash": "alt+s"}));
  const submitted: string[] = [];
  editor.onSubmit = (text) => {
    submitted.push(text);
  };

  editor.setText("aside");
  editor.handleInput("\u001B[D");
  editor.handleInput(ALT_S);
  assert.equal(editor.getText(), "");
  editor.handleInput("x");
  editor.handleInput(ALT_S);
  assert.equal(editor.getText(), "x\n\naside");
  editor.handleInput(CTRL_MINUS);
  assert.equal(editor.getText(), "x");
  editor.handleInput(ENTER);
  assert.deepEqual(submitted, ["x"]);

  editor.handleInput(ALT_S);
  assert.equal(editor.getText(), "aside");
  editor.handleInput("!");
  assert.equal(editor.getText(), "asid!e");
  editor.close();
});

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

await test("both history shortcuts recall a repeated slash draft once, while queued and after delivery", async (t) => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const session = SessionManager.create(dir.path, join(dir.path, "sessions"));
  session.appendMessage({role: "user", content: "earlier", timestamp: 1});
  const createEditor = await editorFactory(dir.path, session);
  const editor = createEditor();
  let sent = "";
  editor.onSubmit = (text) => {
    sent = text;
    editor.addToHistory(text);
  };

  const draft = [
    "/unknown ",
    {type: "image", mimeType: "image/png", data: "YWJj"},
  ] as const;

  async function send() {
    const edit = editor.beginExternalEdit("Editing");
    assert.ok(edit);
    assert.equal(
      await edit.submit({draft, cursor: 0}, false, () => true),
      null,
    );
    assert.match(sent, /^\/unknown .+\.png$/u);
    const path = sent.slice("/unknown ".length);
    t.after(() => unlink(path));
    await editor.submissions.remember({
      type: "input",
      source: "interactive",
      streamingBehavior: "steer",
      text: sent,
    });
  }

  function record() {
    editor.recorded(sent, 0);
    session.appendMessage({
      role: "user",
      content: sent,
      timestamp: Date.now() + 1,
    });
  }

  async function checkCycle(key: string) {
    editor.setText("");
    for (const expected of [draft, ["earlier"]]) {
      const changed = Promise.withResolvers<string>();
      editor.onChange = changed.resolve;
      editor.handleInput(key);
      await changed.promise;
      assert.deepEqual(editor.handoff().current.draft, expected);
    }
  }

  await send();
  record();
  await send();
  await checkCycle(UP);
  await checkCycle(ALT_SHIFT_UP);
  record();
  await checkCycle(UP);
  await checkCycle(ALT_SHIFT_UP);
  editor.close();

  const reopened = createEditor();
  reopened.handleInput(UP);
  await setImmediate();
  assert.deepEqual(reopened.handoff().current.draft, [sent]);
  reopened.close();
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

await test("a live edit leaves the native draft alone until one undoable return", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const createEditor = await editorFactory(dir.path);
  const editor = createEditor(new Keys({"composer.stash": "alt+s"}));
  editor.setText("aside");
  editor.handleInput(ALT_S);
  editor.setText("draft");
  editor.handleInput("\u001B[D");
  const before = editor.handoff().current;
  let interrupted = false;
  editor.onEscape = () => {
    interrupted = true;
  };
  editor.onSubmit = () => assert.fail("submitted while editing");
  const edit = editor.beginExternalEdit("Editing elsewhere");
  assert.ok(edit);
  assert.deepEqual(edit.original, {draft: ["draft"], cursor: 4});
  assert.equal(editor.beginExternalEdit("second"), undefined);
  assert.match(editor.render(40).join("\n"), /Editing elsewhere/u);
  for (const key of ["x", ALT_S, CTRL_MINUS, ENTER, "\u001B"]) {
    editor.handleInput(key);
  }
  assert.ok(interrupted);
  assert.ok(edit.finish({draft: ["draft"], cursor: 0}));
  assert.equal(editor.handoff().current, before);

  const next = editor.beginExternalEdit("Editing");
  assert.ok(next);
  assert.equal(edit.finish(), false);
  assert.ok(next.finish({draft: ["returned"], cursor: 2}));
  assert.equal(editor.getText(), "returned");
  assert.equal(editor.getCursor().col, 2);
  editor.handleInput(CTRL_MINUS);
  assert.equal(editor.handoff().current, before);
  editor.close();
});

await test("live submission checks readiness after image preparation and yields to queue retrieval", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const createEditor = await editorFactory(dir.path);
  const editor = createEditor(new Keys({"app.message.dequeue": "alt+s"}));
  editor.setText("draft");
  editor.onAction("app.message.dequeue", () =>
    editor.setText(`queued\n\n${editor.getExpandedText()}`),
  );
  const sent: string[] = [];
  editor.onSubmit = (text) => {
    sent.push(text);
  };
  const edit = editor.beginExternalEdit("Editing");
  assert.ok(edit);
  const snapshot = {
    draft: [{type: "image", mimeType: "image/png", data: "YWJj"}],
    cursor: 1,
  } as const;
  let ready = true;
  const pending = edit.submit(snapshot, false, () => ready);
  ready = false;
  assert.ok(await pending);
  assert.ok(edit.valid());
  assert.equal(editor.getText(), "draft");

  const retry = edit.submit(snapshot, false, () => true);
  editor.handleInput(ALT_S);
  assert.ok(await retry);
  assert.equal(edit.valid(), false);
  editor.handleInput(ENTER);
  assert.deepEqual(sent, []);
  assert.equal(edit.finish(snapshot), false);
  assert.equal(editor.getText(), "queued\n\ndraft");
  assert.deepEqual(sent, []);

  const next = editor.beginExternalEdit("Editing");
  assert.ok(next);
  const text = {
    draft: ["send ", {type: "paste", text: "this"}],
    cursor: 6,
  } as const;
  editor.disableSubmit = true;
  assert.ok(await next.submit(text, false, () => true));
  assert.ok(next.valid());
  editor.disableSubmit = false;
  assert.equal(await next.submit(text, false, () => true), null);
  assert.deepEqual(sent, ["send this"]);
  assert.equal(editor.getText(), "");
  assert.equal(next.valid(), false);
  Object.assign(editor, {
    onSubmit: () => Promise.reject(new Error("Could not queue")),
  });
  const rejected = editor.beginExternalEdit("Editing");
  assert.ok(rejected);
  assert.equal(
    await rejected.submit(text, false, () => true),
    "Could not queue",
  );
  editor.close();
});

await test("live follow-up validates, sends and recalls the supplied structured draft", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const createEditor = await editorFactory(dir.path);
  const editor = createEditor();
  editor.setText("original");
  editor.onSubmit = () => assert.fail("expected follow-up");
  let raw = "";
  editor.onAction("app.message.followUp", () => {
    raw = editor.getExpandedText();
    editor.addToHistory(raw);
  });
  const edit = editor.beginExternalEdit("Editing");
  assert.ok(edit);
  assert.match(
    (await edit.submit(
      {draft: [{type: "missing"}], cursor: 1},
      true,
      () => true,
    )) ?? "",
    /missing image 1/u,
  );
  assert.ok(edit.valid());
  const draft = [
    "check ",
    {type: "image", mimeType: "image/png", data: "YWJj"},
  ] as const;
  assert.equal(await edit.submit({draft, cursor: 7}, true, () => true), null);
  assert.equal(edit.valid(), false);
  assert.match(raw, /^check \[Image 1\]\n\n\[composer:/u);
  assert.equal(editor.getExpandedText(), "");
  editor.handleInput(UP);
  await setImmediate();
  assert.deepEqual(editor.handoff().current.draft, draft);
  editor.close();
});

await test("completing a path leaves out only a marked @, and continues inside a folder", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "editor-"));
  const createEditor = await editorFactory(dir.path);
  const image = {type: "image", mimeType: "image/png", data: "YWJj"} as const;

  // Pi 1.10 file tools ignore a leading `@`. Pi 1.11 tools treat it as part of
  // the path, so Pi marks it for the editor to leave out.
  for (const trigger of [undefined, "@"]) {
    const pi = new CombinedAutocompleteProvider([], dir.path);
    const editor = createEditor();
    editor.setAutocompleteProvider({
      applyCompletion: pi.applyCompletion.bind(pi),
      getSuggestions(lines, line, col) {
        const prefix = /@\S*$|@"[^"]*$/u.exec(lines[line]!.slice(0, col))?.[0];
        const label = {"@": "my docs/", '@"my docs/n': "note.md"}[prefix ?? ""];
        if (!prefix || !label) return Promise.resolve(null);

        const path = label === "note.md" ? "my docs/note.md" : label;
        return Promise.resolve({
          prefix,
          items: [{value: `@"${path}"`, label, trigger}],
        });
      },
    });
    const complete = async (key: string) => {
      editor.handleInput(key);
      await setImmediate();
      editor.handleInput(TAB);
      return editor.handoff().current;
    };

    editor.restoreRejected([image, " "]);
    const at = trigger ? "" : "@";
    // Pi puts the cursor inside the closing quote of a folder.
    const folder = ` ${at}"my docs/"`;
    const inside = await complete("@");
    assert.deepEqual(inside.draft, [image, folder]);
    assert.equal(inside.cursor, folder.length);

    const file = ` ${at}"my docs/note.md" `;
    const done = await complete("n");
    assert.deepEqual(done.draft, [image, file]);
    assert.equal(done.cursor, file.length + 1);
    editor.close();
  }
});
