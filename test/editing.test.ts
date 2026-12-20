import assert from "node:assert/strict";
import {test} from "node:test";
import {visibleWidth} from "@earendil-works/pi-tui";
import {type Picture, plain} from "../src/draft.js";
import {Editing} from "../src/editing.js";
import {Layout} from "../src/layout.js";

const first: Picture = {type: "image", data: "A", mimeType: "image/png"};
const second: Picture = {...first, data: "B"};

await test("the space between pasted images can be deleted and replaced", () => {
  const editor = new Editing();
  editor.paste("", [first]);
  editor.paste("", [second]);

  const {draft} = editor.current;
  assert.equal(plain(draft, "expanded"), "[Image 1] [Image 2]");

  // Just after the first chip, the cursor is on the space and selects no chip.
  const layout = new Layout(draft, 80);
  const separator = visibleWidth("[▧ 1]");
  editor.move(layout.offset(0, separator));
  assert.ok(!editor.current.selected);

  editor.erase("char", false);
  assert.deepEqual(editor.current.draft, [first, second]);
  assert.equal(
    new Layout(editor.current.draft, 80).position(1).column,
    separator,
  );

  editor.insert(["  note\n"]);
  editor.erase("char", true);
  assert.deepEqual(editor.current.draft, [first, "  note", second]);
});

await test("Backspace and Delete remove a clicked chip, and Undo selects it again", () => {
  const editor = new Editing();
  editor.reset([first, " ", second]);
  const layout = new Layout(editor.current.draft, 80);

  for (const backwards of [true, false]) {
    // Click inside the second chip.
    editor.move(layout.offset(0, visibleWidth("[▧ 1] [▧")));
    editor.erase("char", backwards);
    assert.deepEqual(editor.current.draft, [first, " "]);

    editor.undoEdit();
    assert.ok(editor.current.selected);
    assert.equal(editor.current.cursor, 2);
  }

  // Backspace removes a selected chip even with nothing before it.
  editor.move(0);
  editor.erase("char", true);
  assert.deepEqual(editor.current.draft, [" ", second]);
});
