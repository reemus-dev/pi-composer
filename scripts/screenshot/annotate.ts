import type {Page} from "playwright-core";
import {ICONS} from "../../src/icons.ts";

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
const CARD = {left: 76, top: 302, padding: 46, paddingBottom: 24};

const STYLE = `
  * { box-sizing: border-box; margin: 0; }
  body {
    overflow: hidden;
    color: #faf9f6;
    font: 400 34px/1.22 Inter;
    letter-spacing: -0.014em;
    background:
      radial-gradient(ellipse 65% 72% at 18% 30%, #fc7d541c, transparent 75%),
      radial-gradient(ellipse 62% 68% at 88% 90%, #a988df17, transparent 75%),
      linear-gradient(#1c1918, #100f0f);
  }
  header { position: absolute; top: 66px; width: 100%; text-align: center; }
  h1 {
    font-size: 112px;
    font-weight: 810;
    line-height: 1;
    letter-spacing: -0.034em;
    word-spacing: 0.075em;
  }
  p { color: #c0b9b2; }
  header p { margin-top: 24px; font-size: 44px; letter-spacing: -0.022em; }
  .card {
    position: absolute;
    left: ${CARD.left}px;
    top: ${CARD.top}px;
    padding: ${CARD.padding}px ${CARD.padding}px ${CARD.paddingBottom}px;
    background: #101010;
    border-radius: 36px;
    box-shadow: 0 0 0 2px #ffffff24, 0 24px 54px #0006;
  }
  img { display: block; }
  svg { position: absolute; inset: 0; }
  .lines {
    fill: none;
    stroke: #dea98e;
    stroke-width: 2.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .lines path { opacity: 0.67; }
  .callout {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 22px;
    transform: translateY(-50%);
    white-space: nowrap;
  }
  .icon { width: 47px; font: 37px/1 "Roboto Mono RF"; color: #fc7d54; }
  h2 { font-size: 40px; line-height: 1.16; font-weight: 690; letter-spacing: -0.024em; }
  .callout p { margin-top: 3px; font-size: 33px; }
  .single h2 { font-weight: 580; font-size: 37px; letter-spacing: -0.014em; }
  .single .icon { font-size: 34px; }`;

/** Presents the capture with a title and labels, and returns the finished PNG. */
export async function annotate(page: Page, capture: Capture) {
  const {cell, image, paste, preview, reused, selection, toolbar} = capture;
  const left = (column: number) =>
    CARD.left + CARD.padding + column * cell.width;
  const top = (row: number) => CARD.top + CARD.padding + row * cell.height;
  const height = top(0) + capture.height + CARD.paddingBottom + 82;
  const labelX = left(0) + capture.width + 104;
  const lineEnd = labelX - 28;
  const after = ({x, y, width}: Cells, gap = 26) => ({
    x: left(x + width) + gap,
    y: top(y + 0.5),
  });
  const pointer = after(selection, -8);
  const icons = ICONS.nerd;
  const callouts = [
    {
      from: {x: left(preview.columns), y: top(0) + 60},
      icon: "\uF06E",
      title: "Image previews",
      detail: "Click or use the arrow keys",
    },
    {from: after(image), icon: icons.image, title: "Paste or drop screenshots"},
    {from: after(paste), icon: icons.paste, title: "Long pastes stay compact"},
    {from: after(reused), icon: "\uF0C1", title: "Same image, sent once"},
    {
      from: after(selection),
      icon: "\uF245",
      title: "Drag to copy text & images",
    },
  ];

  // Route the leftmost button to the highest label to avoid crossing lines.
  const tools = [
    {
      at: toolbar.undo,
      icon: icons.undo,
      title: "Undo & redo",
      detail: "Even after clearing a draft",
    },
    {
      at: toolbar.stash,
      icon: icons.stash,
      title: "Stash a draft",
      detail: "Restore it with its images",
    },
    {
      at: toolbar.history,
      icon: icons.history,
      title: "Search history",
      detail: "Find prompts across sessions",
    },
  ].map(({at, icon, title, detail}, index) => {
    const x = left(at.x + 0.5) + 4;
    const bottom = top(at.y + 0.5) - 38;
    const y = bottom - 74 - (2 - index) * 154;
    return {icon, title, detail, x, y, bottom};
  });

  function label(
    y: number,
    {icon, title, detail}: {icon: string; title: string; detail?: string},
  ) {
    return `
      <div class="callout ${detail ? "" : "single"}" style="left: ${labelX}px; top: ${y}px">
        <span class="icon">${icon}</span>
        <div><h2>${title}</h2>${detail ? `<p>${detail}</p>` : ""}</div>
      </div>`;
  }

  await page.setViewportSize({width: WIDTH, height});
  await page.setContent(`
    <style>${STYLE}</style>
    <header>
      <h1>Pi Composer</h1>
      <p>A better prompt editor for Pi</p>
    </header>
    <div class="card">
      <img src="data:image/png;base64,${capture.png.toString("base64")}"
        width="${capture.width}" height="${capture.height}" />
    </div>
    <svg width="${WIDTH}" height="${height}">
      <g class="lines">
        ${callouts.map(({from: {x, y}}) => `<path d="M${x} ${y} H${lineEnd}" />`).join("")}
        ${tools.map(({x, y, bottom}) => `<path stroke="#bca89e" d="M${x} ${bottom} V${y + 32} Q${x} ${y} ${x + 32} ${y} H${lineEnd}" />`).join("")}
      </g>
      <g fill="#fc7d54">
        ${callouts
          .map(
            ({from: {x, y}}) => `
          <circle cx="${x}" cy="${y}" r="12" opacity="0.17" />
          <circle cx="${x}" cy="${y}" r="5.5" />`,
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
    ${callouts.map((item) => label(item.from.y, item)).join("")}
    ${tools.map((item) => label(item.y, item)).join("")}
  `);
  return page.screenshot();
}
