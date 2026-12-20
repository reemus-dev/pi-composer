import {basename} from "node:path";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  getCapabilities,
  getCellDimensions,
  getImageDimensions,
  Image,
  type ImageDimensions,
  replaceControlCharacters,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type {Picture} from "./draft.js";
import {temporaryName} from "./image-storage.js";

type Cached = {
  dimensions: ImageDimensions | null;
  key?: string;
  lines?: readonly string[];
};

const previews = new WeakMap<Picture, Cached>();

function graphics(
  picture: Picture,
  cached: Cached,
  width: number,
  height: number,
) {
  const protocol = getCapabilities().images;
  if (!protocol || height < 1 || !cached.dimensions) return [];

  const cell = getCellDimensions();
  const key = `${protocol}:${width}:${height}:${cell.widthPx}:${cell.heightPx}`;
  if (cached.key === key && cached.lines) return cached.lines;

  const image = new Image(
    picture.data,
    picture.mimeType,
    {fallbackColor: () => ""},
    {maxWidthCells: width, maxHeightCells: height},
    cached.dimensions,
  );
  const lines = image.render(width);
  // Pi may still be loading its Kitty transcoder. Retry on the next render.
  if (!lines.some(Boolean) || lines.length > height) return [];
  cached.key = key;
  cached.lines = lines;
  return lines;
}

export function preview(
  picture: Picture,
  number: number,
  width: number,
  maxRows: number,
  theme: Theme,
): string[] {
  if (maxRows < 1 || width < 1) return [];

  const cached = previews.get(picture) ?? {
    // History data goes into terminal control sequences verbatim.
    dimensions: /[^A-Za-z0-9+/=]/u.test(picture.data)
      ? null
      : getImageDimensions(picture.data, picture.mimeType),
  };
  previews.set(picture, cached);

  const label = `Image ${number}`;
  const {dimensions} = cached;
  const size = dimensions
    ? `${dimensions.widthPx} × ${dimensions.heightPx}`
    : "";

  const space =
    width - visibleWidth(label) - visibleWidth(size) - (size ? 7 : 2);
  const name =
    picture.path && space > 0 && !temporaryName(picture.path)
      ? truncateToWidth(replaceControlCharacters(basename(picture.path)), space)
      : "";

  const details = [name, size].filter(Boolean).join("  ·  ");
  const fits = visibleWidth(label) + 2 + visibleWidth(details) <= width;
  const caption =
    theme.fg("accent", label) +
    (details && fits ? theme.fg("muted", `  ${details}`) : "");

  return [
    ...graphics(picture, cached, width, maxRows - 1),
    truncateToWidth(caption, width),
  ];
}
