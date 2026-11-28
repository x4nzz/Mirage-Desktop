/**
 * Rasterise build/icon.svg into the PNG sizes Windows and Linux want, then
 * pack the small ones into a real .ico.
 *
 * Run with electron, not node:
 *   node node_modules/electron/cli.js scripts/make-icon.cjs
 *
 * There is no SVG rasteriser in the dependency tree and adding one for a
 * file that changes twice a year is a bad trade, so this uses a transparent
 * BrowserWindow to render the vector and captures it at each size.
 */
const { app, BrowserWindow } = require("electron");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");

const ROOT = join(__dirname, "..");
const SVG = readFileSync(join(ROOT, "build", "icon.svg"), "utf8");
const OUT = join(ROOT, "build", "icons");

const SIZES = [1024, 512, 256, 128, 64, 48, 32, 16];
const ICO_SIZES = [256, 128, 64, 48, 32, 16];

/** ICO is a directory of PNG payloads; 22 bytes of header, 16 per entry. */
function packIco(images) {
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;

  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 0);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.png.length;
  }

  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}

async function capture(size) {
  const encoded = Buffer.from(SVG, "utf8").toString("base64");
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;background:transparent;overflow:hidden}
  img{display:block;width:${size}px;height:${size}px}
</style></head><body>
<img src="data:image/svg+xml;base64,${encoded}" />
</body></html>`;

  // a data: navigation is refused on the second window in a session, so the
  // page goes to disk and loads as a file instead
  const file = join(OUT, `_render-${size}.html`);
  writeFileSync(file, html, "utf8");

  const win = new BrowserWindow({
    width: size,
    height: size,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    useContentSize: true,
    webPreferences: { offscreen: false },
  });

  await win.loadFile(file);
  await new Promise((resolve) => setTimeout(resolve, 160));
  const image = await win.webContents.capturePage();
  win.destroy();
  return image.toPNG();
}

// the first window is destroyed before the second one exists, and the
// default handler quits the app on that - which kills the run mid-loop
app.on("window-all-closed", () => undefined);

app.whenReady().then(async () => {
  mkdirSync(OUT, { recursive: true });

  const pngs = new Map();
  for (const size of SIZES) {
    const png = await capture(size);
    pngs.set(size, png);
    writeFileSync(join(OUT, `icon-${size}.png`), png);
    console.log("icon-" + size + ".png", png.length, "bytes");
  }

  writeFileSync(join(ROOT, "build", "icon.png"), pngs.get(1024));
  writeFileSync(
    join(ROOT, "build", "icon.ico"),
    packIco(ICO_SIZES.map((size) => ({ size, png: pngs.get(size) })))
  );
  console.log("wrote build/icon.png and build/icon.ico");
  app.quit();
});
