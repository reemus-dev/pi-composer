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

async function file(dir: string, name: string) {
  const path = join(dir, name);
  await writeFile(path, png.data, "base64");
  return {...png, path};
}

async function submit(queue: Submissions, draft: Draft) {
  const text = queue.submit(await queue.prepare(draft), true, (raw) => raw);
  const input = queue.input({type: "input", source: "interactive", text});
  assert.ok(input?.action === "transform");
  assert.equal(input.images?.length, 1);
  return input.text;
}

await test("path-only paste attaches images, a dotted command stays literal", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "paste-"));
  const image = await file(dir.path, "example.png");
  assert.equal(
    await pastedPaths(`python3.12 ${image.path}`, dir.path),
    undefined,
  );
  assert.equal(await pastedPaths("not-here.png", dir.path), undefined);
  const dropped = await file(dir.path, "shot [1].png");
  assert.deepEqual(await pastedPaths(String.raw`shot\ \[1\].png`, dir.path), [
    dropped,
  ]);
  await writeFile(join(dir.path, "notes.txt"), "notes");
  assert.deepEqual(await pastedPaths(`notes.txt ${image.path}`, dir.path), [
    "notes.txt ",
    image,
  ]);
});

await test("a quoted path list is text, including when embedded before a real image", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "quote-"));
  const image = await file(dir.path, "example.png");
  const queue = new Submissions(() => []);
  const quote = await submit(queue, ["Check ", image]);
  assert.deepEqual(recorded(quote, []), [quote]);
  const literal = "Copied warning:\n\n[Image omitted: unsupported image]";
  assert.deepEqual(recorded(literal, []), [literal]);
  assert.equal(visiblePrompt(quote, false), quote);
  const draft = [quote + "\n\nReal: ", image];
  const text = await submit(queue, draft);
  assert.deepEqual(recorded(text, [png]), draft);
  assert.equal(visiblePrompt(text, true), plain(draft));
  const omitted = `${text}\n\n[Image omitted: unsupported image]`;
  assert.deepEqual(recorded(omitted, []).at(-1), {type: "missing"});
  assert.match(visiblePrompt(omitted, false), /Image omitted/u);
});

await test("pi-paster recall preserves a written path and replaces only the generated list", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "legacy-"));
  const image = await file(dir.path, "example.png");
  const label = "[#image 7]";
  const body = `See ${image.path} and `;
  const old = `${body}${label}\n\nAttached image paths:\n- ${label}: ${image.path}`;
  const draft = recorded(old, [png]);
  assert.deepEqual(draft, [body, image]);
  const partial = `${body}${label} [#image 9]\n\nAttached image paths:\n- ${label}: ${image.path}\n- [#image 9]: /old.png\n\n[Image omitted: unsupported image]`;
  assert.deepEqual(recorded(partial, [png]), [
    body,
    {type: "missing"},
    " ",
    {type: "missing"},
  ]);
  const text = await submit(new Submissions(() => []), draft);
  assert.equal(
    text,
    `${body}[Image 1]\n\nImage paths (Pi Composer):\nImage 1: ${image.path}`,
  );
});

await test("queue order wins over send order, rewritten text never silently loses an attachment", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "queue-"));
  const queue = new Submissions(() => []);
  const a = await file(dir.path, "a.png");
  const b = await file(dir.path, "b.png");
  const follow = await submit(queue, ["Check ", b]);
  const steer = await submit(queue, ["Check ", a]);
  assert.deepEqual(
    queue.retrieve(`${steer}\n\n${follow}\n\ndraft`, ["draft"]),
    ["Check ", a, "\n\nCheck ", b, "\n\ndraft"],
  );
  const message = await submit(queue, ["Check ", a]);
  const rewritten = queue.retrieve(message.replace("Check", "Review"), []);
  assert.match(plain(rewritten), /^Review .*\[missing image 1\]$/su);
});

await test("distinct pixels are sent once while real references survive split literal labels", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "references-"));
  const first = await file(dir.path, "first.png");
  const same = await file(dir.path, "same.png");
  const second = {...png, data: "YWJj", path: join(dir.path, "other.png")};
  await writeFile(second.path, second.data, "base64");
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

await test("later idle inputs in a compaction flush precede delivery of the first prompt", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "order-"));
  const image = await file(dir.path, "a.png");
  const queue = new Submissions(() => []);
  const draft = ["Check ", image];
  const text = queue.submit(await queue.prepare(draft), true, (raw) => raw);
  assert.deepEqual(
    queue.queued().map((item) => item.draft),
    [draft],
  );
  const first = queue.input({type: "input", source: "interactive", text});
  assert.ok(first?.action === "transform");
  queue.input({type: "input", source: "interactive", text: "next"});
  assert.deepEqual(
    queue.delivered(`${first.text}\n\n[Image omitted: unsupported image]`, 0),
    {draft, omitted: true},
  );
  assert.equal(queue.queued().length, 0);
});

await test("a failed compaction batch restores each attachment once and never resends a processed receipt", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "flush-"));
  const image = await file(dir.path, "a.png");
  const queue = new Submissions(() => []);
  const held = async (draft: Draft) =>
    queue.submit(await queue.prepare(draft), true, (raw) => raw);
  const flush = (text: string) =>
    queue.input({type: "input", source: "interactive", text});
  const a = await held(["A ", image]);
  const b = await held(["B ", image]);
  assert.equal(flush(a)?.action, "transform");
  const transformed = flush(b);
  assert.ok(transformed?.action === "transform");
  queue.release("settled");
  assert.deepEqual(
    queue.retrieve(`${transformed.text}\n\n${a}\n\n${b}\n\ntail`, ["tail"]),
    ["B ", image, "\n\nA ", image, "\n\ntail"],
  );
  const original = await held(["Original ", image]);
  const delivery = flush(original);
  assert.ok(delivery?.action === "transform");
  const quotation = await held([`${delivery.text}\n\nAlso `, image]);
  assert.deepEqual(queue.retrieve(`${original}\n\n${quotation}`, []), [
    "Original ",
    image,
    `\n\n${delivery.text}\n\nAlso `,
    image,
  ]);
  const c = await held(["C ", image]);
  assert.equal(flush(c)?.action, "transform");
  assert.deepEqual(flush(c), {action: "restore", draft: ["C ", image]});
  const d = await held(["D ", image]);
  const sent = flush(d);
  assert.ok(sent?.action === "transform");
  queue.delivered(sent.text, 1);
  assert.equal(flush(d)?.action, "handled");
});

await test("queue retrieval never borrows an idle or settled submission's pixels", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "identity-"));
  const image = await file(dir.path, "a.png");
  const queue = new Submissions(() => []);
  const current = ["Check ", image];
  const first = queue.submit(await queue.prepare(current), false, (raw) => raw);
  const idle = queue.input({type: "input", source: "interactive", text: first});
  assert.ok(idle?.action === "transform");
  const changed = {...image, data: "YWJj"};
  await writeFile(image.path, changed.data, "base64");
  const next = ["Check ", changed];
  const steer = await submit(queue, next);
  assert.notEqual(steer, idle.text);
  assert.deepEqual(queue.retrieve(steer, []), next);
  assert.equal(queue.delivered(idle.text, 1)?.draft, current);
  const later = await submit(queue, next);
  queue.release("settled");
  assert.deepEqual(queue.retrieve(later, []), [later]);
});

await test("external editing preserves a paste and captured image, not a literal path or changed file", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "external-"));
  const image = await file(dir.path, "old.png");
  const next = await file(dir.path, "new.png");
  const paste = {type: "paste", text: "line\n".repeat(12)} as const;
  const edit = await externalEdit([image, ` literal ${image.path}\n`, paste]);
  const before = edit.text.slice(0, -1);
  assert.equal(await edit.read(before, dir.path), undefined);
  const ref = before.split(" literal")[0];
  await writeFile(image.path, "changed");
  const moved = ref?.replace("(<", "(").replace(">)", ")");
  const result = await edit.read(
    `edited ${before}${moved} and ${next.path}`,
    dir.path,
  );
  assert.ok(result);
  assert.deepEqual(
    result.items.map((item) => item.path),
    [next.path],
  );
  const kept = ["edited ", image, ` literal ${image.path}\n`, paste, image];
  assert.deepEqual(await result.apply(new Set()), [
    ...kept,
    ` and ${next.path}`,
  ]);
  assert.deepEqual(await result.apply(new Set([0])), [...kept, " and ", next]);
});

await test("external edits distinguish two sources of one image from Markdown examples and replacements", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "links-"));
  const first = await file(dir.path, "first.png");
  const second = await file(dir.path, "second.png");
  const replacement = await file(dir.path, "new image.png");
  const edit = await externalEdit(["\t", first, " vs ", second]);
  const examples =
    "\nExample: ![Image 1](https://example.org/a.png) or ![Image 1]";
  const body = edit.text.trimEnd();
  const result = await edit.read(body + examples, dir.path);
  assert.ok(result);
  assert.deepEqual(result.literal(), ["\t", first, " vs ", second, examples]);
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

await test("queued text-only skills restore exact invocations without consuming adjacent messages or quotes", async () => {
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
  const commands = ["/skill:inspect", "next", quote, "/skill:inspect args"];
  for (const text of commands) {
    await queue.remember({
      type: "input",
      source: "interactive",
      streamingBehavior: "steer",
      text,
    });
  }
  assert.deepEqual(
    queue.retrieve(`${block}\n\nnext\n\n${quote}\n\n${block}\n\nargs`, []),
    [commands.join("\n\n")],
  );
});

await test("skills round-trip through Pi expansion and templates keep image paths out of arguments", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "prompt-"));
  const image = await file(dir.path, "example.png");
  const path = join(dir.path, "review.md");
  const sourceInfo = {
    path,
    source: "local",
    origin: "top-level",
    scope: "user",
  } as const;
  const queue = new Submissions(() => [
    {name: "skill:inspect", source: "skill", sourceInfo},
    {name: "review", source: "prompt", sourceInfo},
  ]);
  const draft = ["/skill:inspect Check ", image];
  const command = await submit(queue, draft);
  const expanded = command.replace(
    "/skill:inspect ",
    '<skill name="inspect" location="/skill.md">\nInspect\n</skill>\n\n',
  );
  const standalone = await submit(queue, ["Check ", image]);
  assert.deepEqual(queue.retrieve(`${standalone}\n\n${expanded}`, []), [
    "Check ",
    image,
    "\n\n/skill:inspect Check ",
    image,
  ]);
  assert.deepEqual(recorded(expanded, [png]), draft);
  await writeFile(path, "Review $ARGUMENTS please");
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
  const template = ["/review Check ", image];
  const message = await submit(queue, template);
  assert.deepEqual(recorded(message, [png]), [
    "Review Check ",
    image,
    " please",
  ]);
  assert.deepEqual(queue.retrieve(message, []), template);
  await writeFile(path, "/review $ARGUMENTS");
  await assert.rejects(queue.prepare(template), /Nested/u);
  await writeFile(path, "Review $2 then $1");
  await assert.rejects(queue.prepare(template), /placeholder/u);
});
