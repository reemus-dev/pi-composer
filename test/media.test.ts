import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtempDisposable,
  rename,
  rm,
  symlink,
  truncate,
  unlink,
  writeFile,
} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {readSnapshot, snapshotPath} from "../src/image-storage.js";
import {
  candidates,
  MAX_IMAGE_BYTES,
  pastedPaths,
  pastedText,
  PasteError,
} from "../src/media.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

async function writeImage(dir: string, name: string) {
  const path = join(dir, name);
  await writeFile(path, PNG);
  return {
    type: "image",
    path,
    data: PNG.toString("base64"),
    mimeType: "image/png",
  } as const;
}

await test("review finds whole image paths in prose, and never matches only the end of a missing path", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "mentions-"));
  const cwd = dir.path;

  for (const parent of ["My shots", "shots", "trail "]) {
    await mkdir(join(cwd, parent));
    await writeFile(join(cwd, parent, "a b.png"), PNG);
  }
  await writeFile(join(cwd, "b.png"), PNG);

  const text =
    'Compare My shots/a b.png, see https://host/log then b.png! In input/output: (b.png), "trail /a b.png".';
  const found = await candidates(text, cwd);
  assert.deepEqual(
    found.map(({start, end}) => text.slice(start, end)),
    ["My shots/a b.png", "b.png", "b.png", '"trail /a b.png"'],
  );

  // Each one ends in the name of a real file.
  for (const missing of [
    "https://host/b.png",
    "https://host/?file=b.png",
    "./missing/a b.png",
    "missing/a b.png",
    '"missing a b.png"',
  ]) {
    assert.deepEqual(await candidates(missing, cwd), [], missing);
  }

  const prose = "For input/output use b.png; then see:b.png.";
  assert.deepEqual(
    (await candidates(prose, cwd)).map(({start, end}) =>
      prose.slice(start, end),
    ),
    ["b.png", "b.png"],
  );

  // The folder name ends in a space.
  const path = join(cwd, "trail /a b.png");
  assert.deepEqual(await pastedPaths(`"${path}"`, cwd), [
    {type: "image", path, data: PNG.toString("base64"), mimeType: "image/png"},
  ]);
});

await test("loading a reviewed image fails once its file has changed or gone", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "review-"));
  const path = join(dir.path, "shot.png");
  await writeFile(path, PNG);

  const [item] = await candidates(path, dir.path);
  assert.ok(item);
  assert.equal(item.size, PNG.length);
  assert.equal((await item.load()).data, PNG.toString("base64"));

  // A different file with the same path and size.
  await rename(path, `${path}.old`);
  await writeFile(path, Buffer.alloc(PNG.length));
  await assert.rejects(item.load(), /changed/iu);

  await unlink(path);
  await assert.rejects(item.load(), /read/iu);
});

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

await test("a paste over the image count or size limit keeps its text for review", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "batch-"));
  const names = Array.from({length: 7}, (_, i) => `${i}.png`);
  for (const name of names) {
    await writeFile(
      join(dir.path, name),
      Buffer.concat([PNG, Buffer.from(name)]),
    );
  }

  const assertNeedsReview = async (text: string) => {
    await assert.rejects(
      pastedPaths(text, dir.path),
      (error) =>
        error instanceof PasteError &&
        error.text === text &&
        /review attachments/iu.test(error.message),
    );
  };

  // Six images fit, and repeating one doesn't count again.
  assert.ok(
    await pastedPaths([...names.slice(0, 6), "0.png"].join(" "), dir.path),
  );
  await assertNeedsReview(names.join(" "));

  // The first file uses the whole size limit, so no other image fits.
  await truncate(join(dir.path, "0.png"), MAX_IMAGE_BYTES);
  await assertNeedsReview("0.png 1.png");

  await truncate(join(dir.path, "0.png"), MAX_IMAGE_BYTES + 1);
  const [large] = await candidates("0.png", dir.path);
  assert.ok(large);
  await assert.rejects(large.load(), /50 MiB/u);
});

await test("a copied image restores while intact, and keeps the pasted text once altered or deleted", async (t) => {
  const bytes = Buffer.concat([PNG, Buffer.from(randomUUID())]);
  const picture = {
    type: "image",
    data: bytes.toString("base64"),
    mimeType: "image/png",
  } as const;
  const path = await snapshotPath(picture);
  // The test deletes this copy itself, unless it fails first.
  t.after(() => rm(path, {force: true}));

  const text = `See ${path}.`;
  assert.deepEqual(await pastedText(text, tmpdir()), {
    text: "",
    draft: ["See ", {...picture, path}, "."],
  });

  await writeFile(path, Buffer.concat([PNG, Buffer.from(randomUUID())]));
  assert.deepEqual(await pastedText(text, tmpdir()), {
    text,
    draft: ["See ", {type: "missing"}, "."],
  });
  const [changed] = await candidates(path, tmpdir());
  assert.ok(changed);
  await assert.rejects(changed.load(), /changed/iu);

  // Copying again leaves the changed file alone, so old references stay missing.
  const replacement = await snapshotPath(picture);
  t.after(() => unlink(replacement));
  assert.notEqual(path, replacement);
  assert.equal(await readSnapshot(path), undefined);

  await unlink(path);
  assert.deepEqual(await pastedText(text, tmpdir()), {
    text,
    draft: ["See ", {type: "missing"}, "."],
  });
});

await test("a copied image is rejected if it is too large, linked or readable by others", async (t) => {
  const bytes = Buffer.concat([PNG, Buffer.from(randomUUID())]);
  const path = await snapshotPath({
    type: "image",
    data: bytes.toString("base64"),
    mimeType: "image/png",
  });
  t.after(() => unlink(path));

  assert.equal(await readSnapshot(path, bytes.length - 1), undefined);

  // The link has a valid copy's name and leads to the right bytes.
  const link = path.replace(/\.png$/u, "-1.png");
  await symlink(path, link);
  t.after(() => unlink(link));
  assert.equal(await readSnapshot(link), undefined);

  await chmod(path, 0o644);
  assert.equal(await readSnapshot(path), undefined);
});
