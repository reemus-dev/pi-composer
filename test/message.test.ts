import assert from "node:assert/strict";
import {mkdtempDisposable, readFile, unlink, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {type Draft, type Picture, plain} from "../src/draft.js";
import {snapshotPath} from "../src/image-storage.js";
import {recorded, Submissions, visiblePrompt} from "../src/message.js";
import {externalEdit} from "../src/transfer.js";

const png: Picture = {
  type: "image",
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};

async function writeImage(dir: string, name: string) {
  const path = join(dir, name);
  await writeFile(path, png.data, "base64");
  return {...png, path};
}

/** Submits a draft while Pi is busy and returns the raw text that Pi holds. */
async function hold(queue: Submissions, draft: Draft) {
  return queue.submit(await queue.prepare(draft), true, (raw) => raw);
}

/** Passes held text through the input event, as Pi does after compaction. */
function flush(queue: Submissions, text: string) {
  const result = queue.input({type: "input", source: "interactive", text});
  assert.ok(result?.action === "transform");
  return result;
}

/** Holds and flushes a draft with one image. Returns the text in Pi's queue. */
async function enqueue(queue: Submissions, draft: Draft) {
  const input = flush(queue, await hold(queue, draft));
  assert.equal(input.images?.length, 1);
  return input.text;
}

function command(
  name: string,
  source: "skill" | "prompt" | "extension",
  path: string,
) {
  return {
    name,
    source,
    sourceInfo: {path, source: "local", origin: "top-level", scope: "user"},
  } as const;
}

// ─── Path lists and recorded messages ───

await test("a quoted path list stays text, even in a message with a real image", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "quote-"));
  const image = await writeImage(dir.path, "example.png");
  const queue = new Submissions(() => []);

  // Without images, a generated path list or a warning is only quoted text.
  const quote = await enqueue(queue, ["Check ", image]);
  assert.deepEqual(recorded(quote, []), [quote]);
  const warning = "Copied warning:\n\n[Image omitted: unsupported image]";
  assert.deepEqual(recorded(warning, []), [warning]);
  assert.equal(visiblePrompt(quote, false), quote);

  // With an image, only the last path list belongs to the message.
  const draft = [quote + "\n\nReal: ", image];
  const text = await enqueue(queue, draft);
  assert.deepEqual(recorded(text, [png]), draft);
  assert.equal(visiblePrompt(text, true), plain(draft));

  // Pi's own note after the path list means it dropped the image.
  const omitted = `${text}\n\n[Image omitted: unsupported image]`;
  assert.deepEqual(recorded(omitted, []).at(-1), {type: "missing"});
  assert.match(visiblePrompt(omitted, false), /Image omitted/u);
});

await test("identical images are sent once, and typed or pasted image labels stay text", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "references-"));
  const first = await writeImage(dir.path, "first.png");
  const same = await writeImage(dir.path, "same.png");
  const second = {...png, data: "YWJj", path: join(dir.path, "other.png")};
  await writeFile(second.path, second.data, "base64");

  // "[Image " and the paste form a literal "[Image 1]" only once joined.
  const paste = {type: "paste", text: "1] not an attachment\n"} as const;
  const draft = [
    "[Image ",
    paste,
    first,
    " then ",
    second,
    " [Image 1] ",
    same,
  ];

  const queue = new Submissions(() => []);
  const result = flush(queue, await hold(queue, draft));
  assert.deepEqual(
    result.images?.map((image) => image.data),
    [first.data, second.data],
  );
  assert.equal(
    visiblePrompt(result.text, true),
    "[Image 1] not an attachment\n[Image 1] then [Image 2] [Image 1] [Image 1]",
  );

  // A saved message holds the paste only as text. Composer keeps the original
  // draft and restores its chip when it retrieves queued input.
  assert.deepEqual(recorded(result.text, [png, second]), [
    "[Image " + paste.text,
    first,
    " then ",
    second,
    " [Image 1] ",
    same,
  ]);
  assert.deepEqual(queue.retrieve(result.text, []), draft);
});

await test("pi-paster messages restore their images and keep a path the user typed", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "legacy-"));
  const image = await writeImage(dir.path, "example.png");
  const label = "[#image 7]";
  const body = `See ${image.path} and `;

  const complete = `${body}${label}\n\nAttached image paths:\n- ${label}: ${image.path}`;
  const draft = recorded(complete, [png]);
  assert.deepEqual(draft, [body, image]);

  // With one of two images omitted, nothing shows which label the other fits.
  const partial = `${body}${label} [#image 9]\n\nAttached image paths:\n- ${label}: ${image.path}\n- [#image 9]: /old.png\n\n[Image omitted: unsupported image]`;
  assert.deepEqual(recorded(partial, [png]), [
    body,
    {type: "missing"},
    " ",
    {type: "missing"},
  ]);

  // Sending the restored draft replaces pi-paster's list with Composer's.
  const resent = await enqueue(new Submissions(() => []), draft);
  assert.equal(
    resent,
    `${body}[Image 1]\n\nImage paths (Pi Composer):\nImage 1: ${image.path}`,
  );
});

// ─── Queue retrieval and delivery ───

await test("retrieval follows Pi's queue order, not the order of sending", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "queue-"));
  const queue = new Submissions(() => []);
  const imageA = await writeImage(dir.path, "a.png");
  const imageB = await writeImage(dir.path, "b.png");

  // Pi returns the later message first.
  const sentFirst = await enqueue(queue, ["Check ", imageB]);
  const sentSecond = await enqueue(queue, ["Check ", imageA]);
  assert.deepEqual(
    queue.retrieve(`${sentSecond}\n\n${sentFirst}\n\ndraft`, ["draft"]),
    ["Check ", imageA, "\n\nCheck ", imageB, "\n\ndraft"],
  );
});

await test("a queued message rewritten by another extension shows its image as missing", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "rewrite-"));
  const image = await writeImage(dir.path, "a.png");
  const queue = new Submissions(() => []);

  const message = await enqueue(queue, ["Check ", image]);
  const rewritten = queue.retrieve(message.replace("Check", "Review"), []);
  assert.match(plain(rewritten), /^Review .*\[missing image 1\]$/su);
});

await test("a prompt held during compaction keeps its draft when more input arrives before delivery", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "order-"));
  const image = await writeImage(dir.path, "a.png");
  const queue = new Submissions(() => []);

  const draft = ["Check ", image];
  const held = await hold(queue, draft);
  assert.deepEqual(
    queue.queued().map((item) => item.draft),
    [draft],
  );

  // After compaction, Pi can process several inputs before it delivers one.
  const first = flush(queue, held);
  queue.input({type: "input", source: "interactive", text: "next"});

  assert.deepEqual(
    queue.delivered(`${first.text}\n\n[Image omitted: unsupported image]`, 0),
    {draft, omitted: true},
  );
  assert.equal(queue.queued().length, 0);
});

await test("a failed compaction flush restores each draft once", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "flush-"));
  const image = await writeImage(dir.path, "a.png");
  const queue = new Submissions(() => []);

  const heldA = await hold(queue, ["A ", image]);
  const heldB = await hold(queue, ["B ", image]);
  flush(queue, heldA);
  const flushedB = flush(queue, heldB);
  queue.release("settled");

  // Pi returns the whole batch, so B appears both as flushed and held text.
  assert.deepEqual(
    queue.retrieve(`${flushedB.text}\n\n${heldA}\n\n${heldB}\n\ntail`, [
      "tail",
    ]),
    ["B ", image, "\n\nA ", image, "\n\ntail"],
  );
});

await test("a held message can quote another queued message and its path list", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "flush-"));
  const image = await writeImage(dir.path, "a.png");
  const queue = new Submissions(() => []);

  const heldOriginal = await hold(queue, ["Original ", image]);
  const {text: quoted} = flush(queue, heldOriginal);
  const heldQuote = await hold(queue, [`${quoted}\n\nAlso `, image]);

  assert.deepEqual(queue.retrieve(`${heldOriginal}\n\n${heldQuote}`, []), [
    "Original ",
    image,
    `\n\n${quoted}\n\nAlso `,
    image,
  ]);
});

await test("a prompt flushed twice returns to the editor, or is dropped if already delivered", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "flush-"));
  const image = await writeImage(dir.path, "a.png");
  const queue = new Submissions(() => []);
  const flushAgain = (text: string) =>
    queue.input({type: "input", source: "interactive", text});

  const undelivered = await hold(queue, ["C ", image]);
  flush(queue, undelivered);
  assert.deepEqual(flushAgain(undelivered), {
    action: "restore",
    draft: ["C ", image],
  });

  const delivered = await hold(queue, ["D ", image]);
  const flushed = flush(queue, delivered);
  queue.delivered(flushed.text, 1);
  assert.equal(flushAgain(delivered)?.action, "handled");
});

await test("retrieval never attaches the image of an idle or settled prompt", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "identity-"));
  const image = await writeImage(dir.path, "a.png");
  const queue = new Submissions(() => []);

  const idleDraft = ["Check ", image];
  const raw = queue.submit(
    await queue.prepare(idleDraft),
    false,
    (text) => text,
  );
  const idle = queue.input({type: "input", source: "interactive", text: raw});
  assert.ok(idle?.action === "transform");

  // The next draft has the same words and path, but the file has changed.
  const changed = {...image, data: "YWJj"};
  await writeFile(image.path, changed.data, "base64");
  const queuedDraft = ["Check ", changed];
  const queued = await enqueue(queue, queuedDraft);
  assert.notEqual(queued, idle.text);
  assert.deepEqual(queue.retrieve(queued, []), queuedDraft);
  assert.equal(queue.delivered(idle.text, 1)?.draft, idleDraft);

  // Once Pi settles, Composer no longer matches this text to a queued prompt.
  const settled = await enqueue(queue, queuedDraft);
  queue.release("settled");
  assert.deepEqual(queue.retrieve(settled, []), [settled]);
});

// ─── External editor ───

await test("external editing keeps pastes and captured images, and only offers added paths for review", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "external-"));
  const image = await writeImage(dir.path, "old.png");
  const added = await writeImage(dir.path, "new.png");
  const paste = {type: "paste", text: "line\n".repeat(12)} as const;

  const edit = await externalEdit([image, ` literal ${image.path}\n`, paste]);
  const before = edit.text.slice(0, -1);
  assert.equal(await edit.read(before, dir.path), undefined);

  // The image's link still means the captured image after its file changes. A
  // copy of the link works too, even without its angle brackets.
  const link = before.split(" literal")[0];
  await writeFile(image.path, "changed");
  const copiedLink = link?.replace("(<", "(").replace(">)", ")");
  const result = await edit.read(
    `edited ${before}${copiedLink} and ${added.path}`,
    dir.path,
  );
  assert.ok(result);
  assert.deepEqual(
    result.items.map((item) => item.path),
    [added.path],
  );

  const kept = ["edited ", image, ` literal ${image.path}\n`, paste, image];
  assert.deepEqual(await result.apply(new Set()), [
    ...kept,
    ` and ${added.path}`,
  ]);
  assert.deepEqual(await result.apply(new Set([0])), [...kept, " and ", added]);
});

await test("external editing separates files with identical images, and reviews a changed link as a new path", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "links-"));
  const first = await writeImage(dir.path, "first.png");
  const second = await writeImage(dir.path, "second.png");
  const replacement = await writeImage(dir.path, "new image.png");
  const edit = await externalEdit(["\t", first, " vs ", second]);

  // Markdown that only resembles an image link stays text.
  const examples =
    "\nExample: ![Image 1](https://example.org/a.png) or ![Image 1]";
  const body = edit.text.trimEnd();
  const unchanged = await edit.read(body + examples, dir.path);
  assert.ok(unchanged);
  assert.deepEqual(unchanged.literal(), [
    "\t",
    first,
    " vs ",
    second,
    examples,
  ]);

  const changed = await edit.read(
    body.replace(second.path, replacement.path),
    dir.path,
  );
  assert.ok(changed);
  assert.deepEqual(changed.literal(), ["\t", first, ` vs ${replacement.path}`]);
  assert.deepEqual(await changed.apply(new Set([0])), [
    "\t",
    first,
    " vs ",
    replacement,
  ]);
});

// ─── Slash commands ───

await test("an extension gets inline snapshots without a receipt, even while Pi is busy", async (t) => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "review-"));
  const image = await writeImage(dir.path, "before edit.png");
  const queue = new Submissions(() => [
    command("review", "extension", "/review.ts"),
  ]);
  const paste = {
    type: "paste",
    text: `Literal [Image 1] ${image.path}\n`,
  } as const;
  const draft = ['/review "', image, '"   ', paste, image];
  const raw = await hold(queue, draft);
  const path = raw.split('"')[1];
  assert.ok(path);
  assert.equal(raw, `/review "${path}"   ${paste.text}${path}`);
  assert.notEqual(path, await snapshotPath(image));
  assert.notEqual(path, image.path);
  t.after(() => unlink(path));
  await writeFile(image.path, "changed");
  assert.equal(await readFile(path, "base64"), image.data);
  assert.deepEqual(queue.queued(), []);
});

await test("queued skills return as typed, without absorbing nearby messages or quotes", async () => {
  const queue = new Submissions(() => [
    command("skill:inspect", "skill", "/skill.md"),
  ]);

  const block =
    '<skill name="inspect" location="/skill.md">\nInspect\n</skill>';
  const quote = `quoted ${block}\n\nargs`;
  const typed = ["/skill:inspect", "next", quote, "/skill:inspect args"];
  for (const text of typed) {
    await queue.remember({
      type: "input",
      source: "interactive",
      streamingBehavior: "steer",
      text,
    });
  }

  // Pi's queue holds each skill as its expanded block.
  assert.deepEqual(
    queue.retrieve(`${block}\n\nnext\n\n${quote}\n\n${block}\n\nargs`, []),
    [typed.join("\n\n")],
  );
});

await test("a skill with an image returns as typed after Pi expands it", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "skill-"));
  const image = await writeImage(dir.path, "example.png");
  const queue = new Submissions(() => [
    command("skill:inspect", "skill", "/skill.md"),
  ]);

  const draft = ["/skill:inspect Check ", image];
  const queued = await enqueue(queue, draft);
  const expanded = queued.replace(
    "/skill:inspect ",
    '<skill name="inspect" location="/skill.md">\nInspect\n</skill>\n\n',
  );

  // The skill's arguments are the same text as this whole message.
  const standalone = await enqueue(queue, ["Check ", image]);
  assert.deepEqual(queue.retrieve(`${standalone}\n\n${expanded}`, []), [
    "Check ",
    image,
    "\n\n/skill:inspect Check ",
    image,
  ]);
  assert.deepEqual(recorded(expanded, [png]), draft);
});

await test("a text-only template returns as typed after Pi expands it", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "template-"));
  const path = join(dir.path, "review.md");
  await writeFile(path, "Review $ARGUMENTS please");
  const queue = new Submissions(() => [command("review", "prompt", path)]);

  const typed = '/review "two words"   here';
  await queue.remember({
    type: "input",
    source: "interactive",
    streamingBehavior: "steer",
    text: typed,
  });
  assert.deepEqual(queue.retrieve("Review two words here please", []), [typed]);
});

await test("a template with an image keeps the path list out of its arguments", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "template-"));
  const image = await writeImage(dir.path, "example.png");
  const path = join(dir.path, "review.md");
  await writeFile(path, "Review ${HOME} $ARGUMENTS please");
  const queue = new Submissions(() => [command("review", "prompt", path)]);

  const draft = ["/review Check ", image];
  const queued = await enqueue(queue, draft);
  assert.deepEqual(recorded(queued, [png]), [
    "Review ${HOME} Check ",
    image,
    " please",
  ]);
  assert.deepEqual(queue.retrieve(queued, []), draft);
});

await test("Pi receives the original invocation with inline paths for nested and positional templates", async (t) => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "template-"));
  const image = await writeImage(dir.path, "example.png");
  const path = join(dir.path, "review.md");
  const queue = new Submissions(() => [command("review", "prompt", path)]);
  const prefix = '/review "two words"   ';
  const draft = [prefix, image];

  for (const template of ["/review $ARGUMENTS", "Review $2 then $1"]) {
    await writeFile(path, template);
    const raw = await hold(queue, draft);
    assert.ok(raw.startsWith(prefix));
    const snapshot = raw.slice(prefix.length);
    assert.equal(await readFile(snapshot, "base64"), image.data);
    t.after(() => unlink(snapshot));
  }
});
