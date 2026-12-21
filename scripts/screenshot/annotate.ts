import type {Page} from "playwright-core";

/** A run of terminal cells on one row, relative to the capture. */
export type Cells = {x: number; y: number; width: number};

export type Capture = {
  png: Buffer;
  width: number;
  height: number;
  cell: {width: number; height: number};
  preview: {columns: number; rows: number};
  image: Cells;
  paste: Cells;
  reused: Cells;
  selection: Cells;
  toolbar: {undo: Cells; stash: Cells; history: Cells};
};

const WIDTH = 2400;
const CARD = {left: 96, top: 372, padding: 48, paddingBottom: 26};
const MARGIN_BOTTOM = 110;

/** Glyphs from the Nerd Font set. */
const ICONS = {
  image: "\uF03E",
  eye: "\uF06E",
  paste: "\u{F039E}",
  link: "\uF0C1",
  pointer: "\uF245",
};

const STYLE = `
  * { box-sizing: border-box; margin: 0; }
  body {
    position: relative;
    overflow: hidden;
    font-family: Inter;
    color: #faf9f6;
    background:
      radial-gradient(900px 620px at 17% 34%, rgb(252 125 84 / 0.2), transparent 70%),
      radial-gradient(1000px 700px at 88% 84%, rgb(190 159 235 / 0.13), transparent 70%),
      linear-gradient(oklch(0.21 0.006 45), oklch(0.15 0.0036 45));
  }
  body::before {
    content: "";
    position: absolute;
    inset: 0;
    background: radial-gradient(rgb(255 255 255 / 0.085) 1.6px, transparent 1.6px) 0 0 / 34px 34px;
    mask: radial-gradient(ellipse 75% 80% at 50% 42%, #000, transparent);
  }
  header { position: absolute; inset: 92px 0 auto; text-align: center; }
  h1 {
    font-size: 132px;
    font-weight: 850;
    line-height: 1;
    letter-spacing: -0.034em;
    word-spacing: 0.05em;
  }
  header p {
    margin-top: 26px;
    font-size: 46px;
    font-weight: 450;
    line-height: 1.2;
    letter-spacing: -0.015em;
    color: #b9b2aa;
  }
  .card {
    position: absolute;
    left: ${CARD.left}px;
    top: ${CARD.top}px;
    padding: ${CARD.padding}px ${CARD.padding}px ${CARD.paddingBottom}px;
    border-radius: 32px;
    background: #101010;
    box-shadow:
      0 0 0 2px rgb(255 255 255 / 0.14),
      0 8px 24px rgb(0 0 0 / 0.35),
      0 40px 100px rgb(0 0 0 / 0.6);
  }
  .card img { display: block; }
  svg { position: absolute; inset: 0; }
  .lines {
    fill: none;
    stroke: #e0a78f;
    stroke-width: 2.5;
    stroke-linecap: round;
  }
  .lines path { opacity: 0.6; }
  .dots { fill: #fc7d54; }
  .halo { opacity: 0.22; }
  .callout {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 26px;
    transform: translateY(-50%);
    white-space: nowrap;
  }
  .icon {
    width: 76px;
    height: 76px;
    display: grid;
    place-items: center;
    border-radius: 20px;
    background: #211a17;
    box-shadow: inset 0 0 0 2px rgb(252 125 84 / 0.38);
    color: #fc7d54;
    font: 36px/1 "Roboto Mono RF";
  }
  .callout h2 {
    font-size: 38px;
    font-weight: 700;
    line-height: 45px;
    letter-spacing: -0.022em;
  }
  .callout p { font-size: 29px; line-height: 37px; color: #b0aaa3; }
  .tool {
    position: absolute;
    font-size: 32px;
    font-weight: 650;
    line-height: 44px;
    letter-spacing: -0.012em;
  }`;

/** Many Nerd Font glyphs are wider than their cell, so center what's drawn. */
function centerIcons() {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");

  for (const icon of document.querySelectorAll<HTMLElement>(".icon span")) {
    context.font = getComputedStyle(icon).font;
    const box = context.measureText(icon.textContent);
    const inkWidth = box.actualBoundingBoxRight - box.actualBoundingBoxLeft;
    const inkCenter =
      box.actualBoundingBoxAscent - box.actualBoundingBoxDescent;
    const lineCenter = box.fontBoundingBoxAscent - box.fontBoundingBoxDescent;
    icon.style.translate = `${(box.width - inkWidth) / 2}px ${(inkCenter - lineCenter) / 2}px`;
  }
}

/** Presents the capture with a title and labels, and returns the finished PNG. */
export async function annotate(page: Page, capture: Capture) {
  const {cell, image, paste, preview, reused, selection, toolbar} = capture;
  const cardRight = CARD.left + 2 * CARD.padding + capture.width;
  const height =
    CARD.top +
    CARD.padding +
    capture.height +
    CARD.paddingBottom +
    MARGIN_BOTTOM;

  const left = (column: number) =>
    CARD.left + CARD.padding + column * cell.width;
  const top = (row: number) => CARD.top + CARD.padding + row * cell.height;
  const after = ({x, y, width}: Cells, gap = 24) => ({
    x: left(x + width) + gap,
    y: top(y + 0.5),
  });

  const callouts = [
    {
      from: {x: left(preview.columns), y: top(preview.rows / 2)},
      icon: ICONS.eye,
      name: "Image preview",
      detail: "Click an image to see it",
    },
    {
      from: after(image),
      icon: ICONS.image,
      name: "Inline images",
      detail: "Paste or drop them anywhere",
    },
    {
      from: after(paste),
      icon: ICONS.paste,
      name: "Collapsed paste",
      detail: "Paste again to expand it",
    },
    {
      from: after(reused),
      icon: ICONS.link,
      name: "Reused image",
      detail: "Same number, sent only once",
    },
    {
      // Leave room for the pointer.
      from: after(selection, 56),
      icon: ICONS.pointer,
      name: "Drag to copy",
      detail: "Text and images together",
    },
  ];
  const calloutLeft = cardRight + 72;

  // Each label sits higher than the one to its left, so their lines never cross.
  const tools = [
    {name: "Undo", at: toolbar.undo},
    {name: "Stash", at: toolbar.stash},
    {name: "History", at: toolbar.history},
  ].map(({name, at}, index) => {
    const bottom = top(at.y) - 2;
    return {
      name,
      x: left(at.x + 0.5) + 4,
      y: bottom - 48 - index * 60,
      bottom,
    };
  });

  const pointer = after(selection, -8);

  await page.setViewportSize({width: WIDTH, height});
  await page.setContent(`
    <style>${STYLE}</style>
    <header>
      <h1>Pi Composer</h1>
      <p>Make Pi a pleasure to write in</p>
    </header>
    <div class="card">
      <img
        src="data:image/png;base64,${capture.png.toString("base64")}"
        width="${capture.width}"
        height="${capture.height}" />
    </div>
    <svg width="${WIDTH}" height="${height}">
      <g class="lines">
        ${callouts.map(({from}) => `<path d="M${from.x + 6} ${from.y} H${calloutLeft}" />`).join("")}
        ${tools.map(({x, y, bottom}) => `<path d="M${x} ${bottom} V${y + 14} Q${x} ${y} ${x - 14} ${y} H${x - 32}" />`).join("")}
      </g>
      <g class="dots">
        ${callouts
          .map(
            ({from}) => `
              <circle class="halo" cx="${from.x}" cy="${from.y}" r="13" />
              <circle cx="${from.x}" cy="${from.y}" r="6" />`,
          )
          .join("")}
      </g>
      <path
        transform="translate(${pointer.x} ${pointer.y + 2}) scale(1.85)"
        d="M0 0V19.5L4.6 15.4L7.6 22.2L10.8 20.8L7.9 14.2H14Z"
        fill="#fff"
        stroke="#101010"
        stroke-width="1.6"
        stroke-linejoin="round" />
    </svg>
    ${callouts
      .map(
        ({from, icon, name, detail}) => `
          <div class="callout" style="left: ${calloutLeft}px; top: ${from.y}px">
            <div class="icon"><span>${icon}</span></div>
            <div><h2>${name}</h2><p>${detail}</p></div>
          </div>`,
      )
      .join("")}
    ${tools.map(({name, x, y}) => `<div class="tool" style="right: ${WIDTH - x + 46}px; top: ${y - 22}px">${name}</div>`).join("")}
  `);
  await page.evaluate(centerIcons);

  return page.screenshot();
}
