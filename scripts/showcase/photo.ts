/**
 * The photo in the guests' example «Derivere x²·eˣ» (data/showcase/): a student's handwritten work on squared paper,
 * as a phone would take it. Drawn here, not photographed, so it shows no real person's handwriting or desk, and no
 * service is involved. The handwriting is the system font Bradley Hand (macOS), each letter nudged a little.
 *
 *   npx tsx scripts/showcase/photo.ts data/showcase/02-derivere-produkt.jpg
 */
import { writeFile } from "node:fs/promises";
import sharp from "sharp";

const out = process.argv[2];
if (!out) throw new Error("Usage: npx tsx scripts/showcase/photo.ts <out.jpg>");

const W = 1120;
const H = 820;
const GRID = 36;
const INK = "#1d2f6f";

/** A fixed pseudo-random sequence, so the photo comes out the same every time. */
let seed = 7;
const random = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};
const jitter = (amount: number) => (random() * 2 - 1) * amount;

/** A piece of a line: plain text, or a superscript. */
type Piece = string | { sup: string } | { arrow: true };

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One handwritten line: every letter its own tspan, a little off the line and a little turned. */
function handLine(x: number, y: number, pieces: Piece[], size = 60): string {
  const spans: string[] = [];
  let offset = 0;
  const letter = (ch: string, fontSize: number, base: number, gap = 0) => {
    const target = base + jitter(1.6);
    const dy = target - offset;
    offset = target;
    const rotate = jitter(4).toFixed(1);
    spans.push(
      `<tspan dy="${dy.toFixed(1)}" dx="${(gap + jitter(0.8)).toFixed(1)}" rotate="${rotate}" font-size="${fontSize}">${escape(ch)}</tspan>`
    );
  };
  for (const piece of pieces) {
    if (typeof piece === "string") for (const ch of piece) letter(ch, size, 0);
    else if ("sup" in piece) for (const ch of piece.sup) letter(ch, size * 0.62, -size * 0.42, 4);
    else {
      // An arrow drawn by hand: a stroke and two short ones at its head, in the flow of the text as spaces.
      spans.push(`<tspan dy="${(-offset).toFixed(1)}" font-size="${size}">  </tspan>`);
      offset = 0;
    }
  }
  return `<text x="${x}" y="${y}" font-family="Bradley Hand" font-weight="bold" fill="${INK}" xml:space="preserve">${spans.join("")}</text>`;
}

/** A hand-drawn arrow from (x1, y) to (x2, y). */
const arrow = (x1: number, x2: number, y: number) =>
  `<path d="M${x1} ${y + 2} Q ${(x1 + x2) / 2} ${y - 3} ${x2} ${y} M${x2 - 14} ${y - 11} L${x2 + 1} ${y} L${x2 - 13} ${y + 12}" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`;

const row = (n: number) => 110 + n * GRID * 4;

const grid = [
  ...Array.from({ length: Math.ceil(W / GRID) + 1 }, (_, i) => `<line x1="${i * GRID + 10}" y1="0" x2="${i * GRID + 10}" y2="${H}"/>`),
  ...Array.from({ length: Math.ceil(H / GRID) + 1 }, (_, i) => `<line x1="0" y1="${i * GRID + 6}" x2="${W}" y2="${i * GRID + 6}"/>`),
].join("");

const paper = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <linearGradient id="light" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fbfaf5"/><stop offset="0.6" stop-color="#f1efe6"/><stop offset="1" stop-color="#dedbd0"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#light)"/>
  <g stroke="#9fb7d4" stroke-width="1.3" opacity="0.75">${grid}</g>
  ${handLine(70, row(0), ["Oppgave 3: Deriver  f(x) = x", { sup: "2" }, "·e", { sup: "x" }], 56)}
  <path d="M70 ${row(0) + 14} q 140 4 270 -2" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>
  ${handLine(130, row(1), ["(u·v)' = u'v + uv'"])}
  ${handLine(130, row(2), ["u = x", { sup: "2" }])}
  ${arrow(350, 460, row(2) - 16)}
  ${handLine(500, row(2), ["u' = 2x"])}
  ${handLine(130, row(3), ["v = e", { sup: "x" }])}
  ${arrow(350, 460, row(3) - 16)}
  ${handLine(500, row(3), ["v' = e", { sup: "x" }])}
  ${handLine(130, row(4), ["f '(x) = 2x·e", { sup: "x" }])}
  <path d="M120 ${row(4) + 18} q 230 6 420 -1 M120 ${row(4) + 27} q 230 6 420 -1" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>
</svg>`;

// The sheet, turned a little on a darker table, lit from the top left, with the grain of a phone camera.
const sheet = await sharp(Buffer.from(paper)).png().toBuffer();
const turned = await sharp(sheet).rotate(-3.4, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
const { width = W, height = H } = await sharp(turned).metadata();
const OUT_W = 1400;
const OUT_H = 1060;
const table = `<svg xmlns="http://www.w3.org/2000/svg" width="${OUT_W}" height="${OUT_H}">
  <defs>
    <radialGradient id="t" cx="0.3" cy="0.25" r="1"><stop offset="0" stop-color="#8a7a66"/><stop offset="1" stop-color="#3f362d"/></radialGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="14"/></filter>
  </defs>
  <rect width="${OUT_W}" height="${OUT_H}" fill="url(#t)"/>
  <rect x="${(OUT_W - width) / 2 + 14}" y="${(OUT_H - height) / 2 + 22}" width="${width}" height="${height}" fill="#000" opacity="0.45" filter="url(#blur)"/>
</svg>`;
const vignette = `<svg xmlns="http://www.w3.org/2000/svg" width="${OUT_W}" height="${OUT_H}">
  <defs><radialGradient id="v" cx="0.42" cy="0.38" r="0.85"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.38"/></radialGradient></defs>
  <rect width="${OUT_W}" height="${OUT_H}" fill="url(#v)"/>
</svg>`;
const noise = await sharp(
  Buffer.from(Array.from({ length: OUT_W * OUT_H }, () => 128 + Math.round(jitter(10)))),
  { raw: { width: OUT_W, height: OUT_H, channels: 1 } }
)
  .toColourspace("srgb")
  .png()
  .toBuffer();

const photo = await sharp(Buffer.from(table))
  .composite([
    { input: turned, left: Math.round((OUT_W - width) / 2), top: Math.round((OUT_H - height) / 2) },
    { input: Buffer.from(vignette) },
    { input: noise, blend: "soft-light" },
  ])
  .png()
  .toBuffer();

const jpeg = await sharp(photo)
  .extract({ left: 40, top: 30, width: OUT_W - 80, height: OUT_H - 60 })
  .resize(1200)
  .blur(0.6)
  .jpeg({ quality: 74, mozjpeg: true })
  .toBuffer();
await writeFile(out, jpeg);
console.log(`${out}: ${jpeg.byteLength} bytes`);
