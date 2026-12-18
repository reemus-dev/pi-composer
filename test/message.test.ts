import assert from "node:assert/strict";
import {mkdtempDisposable, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {type Draft, type Picture, plain} from "../src/draft.js";
import {pastedPaths} from "../src/media.js";
import {recorded, Submissions, visiblePrompt} from "../src/message.js";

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
  const text = await queue.prepare(draft);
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
