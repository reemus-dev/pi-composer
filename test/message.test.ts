import assert from "node:assert/strict";
import {mkdtempDisposable, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {type Draft, type Picture, plain} from "../src/draft.js";
import {pastedPaths} from "../src/media.js";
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

/**
 * Submits a draft with one image while Pi is busy and runs Pi's input event.
 * Returns the text Pi then keeps in its queue.
 */
async function enqueue(queue: Submissions, draft: Draft) {
  const text = queue.submit(await queue.prepare(draft), true, (raw) => raw);
  const input = queue.input({type: "input", source: "interactive", text});

  assert.ok(input?.action === "transform");
  assert.equal(input.images?.length, 1);
  return input.text;
}

// ─── Pasted paths ───

await test("pasted paths attach their images, but a command with an image argument stays text", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "paste-"));
  const image = await writeImage(dir.path, "example.png");

  // The dot makes the command look like a file name.
  assert.equal(
    await pastedPaths(`python3.12 ${image.path}`, dir.path),
    undefined,
  );
  assert.equal(await pastedPaths("not-here.png", dir.path), undefined);

  const escaped = await writeImage(dir.path, "shot [1].png");
  assert.deepEqual(await pastedPaths(String.raw`shot\ \[1\].png`, dir.path), [
    escaped,
  ]);

  await writeFile(join(dir.path, "notes.txt"), "notes");
  assert.deepEqual(await pastedPaths(`notes.txt ${image.path}`, dir.path), [
    "notes.txt ",
    image,
  ]);
});

// ─── Recorded messages ───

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

await test("retrieval follows Pi's queue order and marks an image missing if its message was rewritten", async () => {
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

  // Another extension's input hook can change the text after Composer's.
  const message = await enqueue(queue, ["Check ", imageA]);
  const rewritten = queue.retrieve(message.replace("Check", "Review"), []);
  assert.match(plain(rewritten), /^Review .*\[missing image 1\]$/su);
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
  const text = queue.submit(await queue.prepare(draft), true, (raw) => raw);
  const result = queue.input({type: "input", source: "interactive", text});
  assert.ok(result?.action === "transform");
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

await test("a prompt held during compaction keeps its draft when more input arrives before delivery", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "order-"));
  const image = await writeImage(dir.path, "a.png");
  const queue = new Submissions(() => []);

  const draft = ["Check ", image];
  const text = queue.submit(await queue.prepare(draft), true, (raw) => raw);
  assert.deepEqual(
    queue.queued().map((item) => item.draft),
    [draft],
  );

  // After compaction, Pi can process several inputs before it delivers one.
  const first = queue.input({type: "input", source: "interactive", text});
  assert.ok(first?.action === "transform");
  queue.input({type: "input", source: "interactive", text: "next"});

  assert.deepEqual(
    queue.delivered(`${first.text}\n\n[Image omitted: unsupported image]`, 0),
    {draft, omitted: true},
  );
  assert.equal(queue.queued().length, 0);
});

await test("a failed compaction flush restores each draft once and never resends a delivered prompt", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "flush-"));
  const image = await writeImage(dir.path, "a.png");
  const queue = new Submissions(() => []);

  // Pi holds the raw text during compaction, then flushes it through input.
  const hold = async (draft: Draft) =>
    queue.submit(await queue.prepare(draft), true, (raw) => raw);
  const flush = (text: string) =>
    queue.input({type: "input", source: "interactive", text});

  // Pi returns the whole batch, including a second copy of B as raw text.
  const heldA = await hold(["A ", image]);
  const heldB = await hold(["B ", image]);
  assert.equal(flush(heldA)?.action, "transform");
  const flushedB = flush(heldB);
  assert.ok(flushedB?.action === "transform");
  queue.release("settled");
  assert.deepEqual(
    queue.retrieve(`${flushedB.text}\n\n${heldA}\n\n${heldB}\n\ntail`, [
      "tail",
    ]),
    ["B ", image, "\n\nA ", image, "\n\ntail"],
  );

  // A held message can quote another one, including its path list.
  const heldOriginal = await hold(["Original ", image]);
  const flushedOriginal = flush(heldOriginal);
  assert.ok(flushedOriginal?.action === "transform");
  const heldQuote = await hold([`${flushedOriginal.text}\n\nAlso `, image]);
  assert.deepEqual(queue.retrieve(`${heldOriginal}\n\n${heldQuote}`, []), [
    "Original ",
    image,
    `\n\n${flushedOriginal.text}\n\nAlso `,
    image,
  ]);

  // Flushed again before delivery, a prompt returns to the editor.
  const heldC = await hold(["C ", image]);
  assert.equal(flush(heldC)?.action, "transform");
  assert.deepEqual(flush(heldC), {action: "restore", draft: ["C ", image]});

  // Flushed again after delivery, it is dropped.
  const heldD = await hold(["D ", image]);
  const flushedD = flush(heldD);
  assert.ok(flushedD?.action === "transform");
  queue.delivered(flushedD.text, 1);
  assert.equal(flush(heldD)?.action, "handled");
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

// ─── Skills and prompt templates ───

await test("queued skills return as typed, without absorbing nearby messages or quotes", async () => {
  const queue = new Submissions(() => [
    {
      name: "skill:inspect",
      source: "skill",
      sourceInfo: {
        path: "/skill.md",
        source: "local",
        origin: "top-level",
        scope: "user",
      },
    },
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

await test("skills and templates keep their images, and unsupported templates are rejected", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "prompt-"));
  const image = await writeImage(dir.path, "example.png");
  const templatePath = join(dir.path, "review.md");
  const sourceInfo = {
    path: templatePath,
    source: "local",
    origin: "top-level",
    scope: "user",
  } as const;
  const queue = new Submissions(() => [
    {name: "skill:inspect", source: "skill", sourceInfo},
    {name: "review", source: "prompt", sourceInfo},
  ]);

  // Pi expands a skill after Composer adds the path list.
  const skillDraft = ["/skill:inspect Check ", image];
  const skill = await enqueue(queue, skillDraft);
  const expandedSkill = skill.replace(
    "/skill:inspect ",
    '<skill name="inspect" location="/skill.md">\nInspect\n</skill>\n\n',
  );

  // The skill's arguments are the same text as this whole message.
  const standalone = await enqueue(queue, ["Check ", image]);
  assert.deepEqual(queue.retrieve(`${standalone}\n\n${expandedSkill}`, []), [
    "Check ",
    image,
    "\n\n/skill:inspect Check ",
    image,
  ]);
  assert.deepEqual(recorded(expandedSkill, [png]), skillDraft);

  // Without images, Pi expands the template. Composer restores the typed command.
  await writeFile(templatePath, "Review $ARGUMENTS please");
  const invocation = '/review "two words"   here';
  await queue.remember({
    type: "input",
    source: "interactive",
    streamingBehavior: "steer",
    text: invocation,
  });
  assert.deepEqual(queue.retrieve("Review two words here please", []), [
    invocation,
  ]);

  // With an image, Composer expands it first. Otherwise Pi would insert the
  // path list as part of the arguments.
  const templateDraft = ["/review Check ", image];
  const message = await enqueue(queue, templateDraft);
  assert.deepEqual(recorded(message, [png]), [
    "Review Check ",
    image,
    " please",
  ]);
  assert.deepEqual(queue.retrieve(message, []), templateDraft);

  await writeFile(templatePath, "/review $ARGUMENTS");
  await assert.rejects(queue.prepare(templateDraft), /Nested/u);

  await writeFile(templatePath, "Review $2 then $1");
  await assert.rejects(queue.prepare(templateDraft), /placeholder/u);
});
