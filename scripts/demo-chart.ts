import { encodePng } from '../packages/engine/src/projects/pngShrink.ts';

/** A bar chart as a PNG (made-up numbers, 960×480), as Claude would save one and show it in a reply: for the demo world and the demo computer. */
export function demoChartPng(): Buffer {
  const width = 960;
  const height = 480;
  const data = new Uint8Array(width * height * 4);
  const fill = (x0: number, y0: number, x1: number, y1: number, [r, g, b]: readonly [number, number, number]) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([r, g, b, 255], (y * width + x) * 4);
  };
  fill(0, 0, width, height, [250, 250, 247]);
  for (let line = 1; line < 5; line++) fill(40, line * 84, width - 40, line * 84 + 1, [222, 222, 216]);
  [210, 298, 240, 352, 325, 400, 281].forEach((bar, i) => fill(64 + i * 122, 440 - bar, 154 + i * 122, 440, i === 5 ? [245, 159, 0] : [76, 110, 245]));
  return encodePng({ width, height, data });
}
