import { open } from "node:fs/promises";

/**
 * Metadata reader for local files, with no native dependency.
 *
 * Every tag library that works in Electron either ships a prebuilt binary
 * per platform or is ESM-only and fights the main-process bundle. What a
 * player actually needs is four fields and a cover, and those live in
 * three container formats with published layouts, so this parses them
 * directly:
 *
 *   mp3   ID3v2.3 / ID3v2.4 frames
 *   flac  Vorbis comments and the PICTURE block
 *   m4a   MP4 ilst atoms
 *
 * Anything else (ogg, opus, wav) falls back to the filename, which is a
 * worse answer than a tag but never a wrong one.
 */

export interface Picture {
  mime: string;
  data: Buffer;
}

export interface Tags {
  title?: string;
  artist?: string;
  album?: string;
  durationMs?: number;
  picture?: Picture;
}

/** 12 MB covers every practical album-art block and keeps the read bounded. */
const HEAD_BYTES = 12 * 1024 * 1024;
const MAX_PICTURE = 4 * 1024 * 1024;

async function readHead(file: string): Promise<Buffer> {
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    const length = Math.min(stat.size, HEAD_BYTES);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, 0);
    return buffer;
  } finally {
    await handle.close();
  }
}

function clean(value: string): string {
  return value.replace(/\0[\s\S]*$/, "").replace(/\s+/g, " ").trim();
}

/* ----------------------------------------------------------
   id3v2
   ---------------------------------------------------------- */

function synchsafe(value: number): number {
  return (
    ((value & 0x7f000000) >> 3) |
    ((value & 0x007f0000) >> 2) |
    ((value & 0x00007f00) >> 1) |
    (value & 0x0000007f)
  );
}

function decodeUtf16(data: Buffer): string {
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
    const swapped = Buffer.from(data.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) {
    return data.subarray(2).toString("utf16le");
  }
  return data.toString("utf16le");
}

function decodeText(body: Buffer): string {
  if (!body.length) return "";
  const encoding = body[0];
  const data = body.subarray(1);
  let text: string;
  if (encoding === 0) text = data.toString("latin1");
  else if (encoding === 1) text = decodeUtf16(data);
  else if (encoding === 2) {
    const swapped = Buffer.from(data);
    if (swapped.length % 2 === 0) swapped.swap16();
    text = swapped.toString("utf16le");
  } else text = data.toString("utf8");
  return clean(text);
}

function readApic(body: Buffer): Picture | null {
  if (body.length < 4) return null;
  const encoding = body[0];
  let cursor = 1;

  const mimeEnd = body.indexOf(0, cursor);
  if (mimeEnd < 0) return null;
  const mime = body.toString("latin1", cursor, mimeEnd) || "image/jpeg";
  cursor = mimeEnd + 1;

  cursor += 1; // picture type
  if (cursor >= body.length) return null;

  // description is NUL-terminated in the frame's own encoding
  if (encoding === 1 || encoding === 2) {
    while (cursor + 1 < body.length && !(body[cursor] === 0 && body[cursor + 1] === 0)) {
      cursor += 2;
    }
    cursor += 2;
  } else {
    const descEnd = body.indexOf(0, cursor);
    if (descEnd < 0) return null;
    cursor = descEnd + 1;
  }

  const data = body.subarray(cursor);
  if (data.length < 64 || data.length > MAX_PICTURE) return null;
  return { mime, data };
}

function parseId3v2(buffer: Buffer): Tags {
  if (buffer.length < 10) return {};
  const version = buffer[3];
  const flags = buffer[5];
  const size = synchsafe(buffer.readUInt32BE(6));
  const end = Math.min(buffer.length, 10 + size);

  let cursor = 10;
  if (flags & 0x40) {
    cursor += version === 4 ? synchsafe(buffer.readUInt32BE(cursor)) : buffer.readUInt32BE(cursor) + 4;
  }

  const tags: Tags = {};

  while (cursor + 10 <= end) {
    const id = buffer.toString("latin1", cursor, cursor + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;

    const frameSize =
      version === 4
        ? synchsafe(buffer.readUInt32BE(cursor + 4))
        : buffer.readUInt32BE(cursor + 4);
    if (frameSize <= 0 || cursor + 10 + frameSize > end) break;

    const body = buffer.subarray(cursor + 10, cursor + 10 + frameSize);

    switch (id) {
      case "TIT2":
        tags.title = decodeText(body) || tags.title;
        break;
      case "TPE1":
        tags.artist = decodeText(body) || tags.artist;
        break;
      case "TALB":
        tags.album = decodeText(body) || tags.album;
        break;
      case "TLEN": {
        const value = Number(decodeText(body));
        if (Number.isFinite(value) && value > 0) tags.durationMs = value;
        break;
      }
      case "APIC":
        if (!tags.picture) {
          const picture = readApic(body);
          if (picture) tags.picture = picture;
        }
        break;
      default:
        break;
    }

    cursor += 10 + frameSize;
  }

  return tags;
}

/* ----------------------------------------------------------
   flac
   ---------------------------------------------------------- */

function parseFlac(buffer: Buffer): Tags {
  const tags: Tags = {};
  let cursor = 4;

  while (cursor + 4 <= buffer.length) {
    const header = buffer[cursor];
    const type = header & 0x7f;
    const length = buffer.readUIntBE(cursor + 1, 3);
    const body = buffer.subarray(cursor + 4, cursor + 4 + length);
    if (body.length < length) break;

    if (type === 0 && length >= 18) {
      const sampleRate =
        (body[10] << 12) | (body[11] << 4) | (body[12] >> 4);
      const totalSamples =
        (body[13] & 0x0f) * 0x100000000 +
        body[14] * 0x1000000 +
        body[15] * 0x10000 +
        body[16] * 0x100 +
        body[17];
      if (sampleRate > 0 && totalSamples > 0) {
        tags.durationMs = Math.round((totalSamples / sampleRate) * 1000);
      }
    }

    if (type === 4) {
      let offset = 0;
      const vendorLength = body.readUInt32LE(offset);
      offset += 4 + vendorLength;
      if (offset + 4 <= body.length) {
        const count = body.readUInt32LE(offset);
        offset += 4;
        for (let i = 0; i < count && offset + 4 <= body.length; i += 1) {
          const length2 = body.readUInt32LE(offset);
          offset += 4;
          const entry = body.toString("utf8", offset, offset + length2);
          offset += length2;
          const split = entry.indexOf("=");
          if (split <= 0) continue;
          const key = entry.slice(0, split).toUpperCase();
          const value = clean(entry.slice(split + 1));
          if (key === "TITLE" && !tags.title) tags.title = value;
          if ((key === "ARTIST" || key === "ALBUMARTIST") && !tags.artist) tags.artist = value;
          if (key === "ALBUM" && !tags.album) tags.album = value;
        }
      }
    }

    if (type === 6 && !tags.picture) {
      let offset = 4;
      const mimeLength = body.readUInt32BE(offset);
      offset += 4;
      const mime = body.toString("latin1", offset, offset + mimeLength) || "image/jpeg";
      offset += mimeLength;
      const descLength = body.readUInt32BE(offset);
      offset += 4 + descLength;
      offset += 16; // width, height, depth, colours
      const dataLength = body.readUInt32BE(offset);
      offset += 4;
      const data = body.subarray(offset, offset + dataLength);
      if (data.length > 64 && data.length <= MAX_PICTURE) {
        tags.picture = { mime, data };
      }
    }

    if (header & 0x80) break;
    cursor += 4 + length;
  }

  return tags;
}

/* ----------------------------------------------------------
   mp4 / m4a
   ---------------------------------------------------------- */

interface Atom {
  type: string;
  start: number;
  end: number;
}

function atoms(buffer: Buffer, from: number, to: number): Atom[] {
  const out: Atom[] = [];
  let cursor = from;
  while (cursor + 8 <= to) {
    let size = buffer.readUInt32BE(cursor);
    const type = buffer.toString("latin1", cursor + 4, cursor + 8);
    let header = 8;
    if (size === 1) {
      if (cursor + 16 > to) break;
      size = Number(buffer.readBigUInt64BE(cursor + 8));
      header = 16;
    } else if (size === 0) {
      size = to - cursor;
    }
    if (size < header) break;
    out.push({ type, start: cursor + header, end: Math.min(to, cursor + size) });
    cursor += size;
  }
  return out;
}

function find(buffer: Buffer, list: Atom[], type: string): Atom | undefined {
  return list.find((atom) => atom.type === type);
}

function dataPayload(buffer: Buffer, atom: Atom): { flags: number; body: Buffer } | null {
  const inner = atoms(buffer, atom.start, atom.end);
  const data = find(buffer, inner, "data");
  if (!data) return null;
  const flags = buffer.readUInt32BE(data.start) & 0x00ffffff;
  return { flags, body: buffer.subarray(data.start + 8, data.end) };
}

function parseMp4(buffer: Buffer): Tags {
  const tags: Tags = {};
  const top = atoms(buffer, 0, buffer.length);
  const moov = find(buffer, top, "moov");
  if (!moov) return tags;

  const moovChildren = atoms(buffer, moov.start, moov.end);

  const mvhd = find(buffer, moovChildren, "mvhd");
  if (mvhd) {
    const version = buffer[mvhd.start];
    if (version === 1) {
      const timescale = buffer.readUInt32BE(mvhd.start + 20);
      const duration = Number(buffer.readBigUInt64BE(mvhd.start + 24));
      if (timescale > 0) tags.durationMs = Math.round((duration / timescale) * 1000);
    } else {
      const timescale = buffer.readUInt32BE(mvhd.start + 12);
      const duration = buffer.readUInt32BE(mvhd.start + 16);
      if (timescale > 0) tags.durationMs = Math.round((duration / timescale) * 1000);
    }
  }

  const udta = find(buffer, moovChildren, "udta");
  if (!udta) return tags;

  const meta = find(buffer, atoms(buffer, udta.start, udta.end), "meta");
  if (!meta) return tags;

  // `meta` is a full box: four bytes of version and flags before children
  const ilst = find(buffer, atoms(buffer, meta.start + 4, meta.end), "ilst");
  if (!ilst) return tags;

  for (const entry of atoms(buffer, ilst.start, ilst.end)) {
    const payload = dataPayload(buffer, entry);
    if (!payload) continue;
    if (entry.type === "\u00a9nam") tags.title = clean(payload.body.toString("utf8")) || tags.title;
    else if (entry.type === "\u00a9ART") tags.artist = clean(payload.body.toString("utf8")) || tags.artist;
    else if (entry.type === "\u00a9alb") tags.album = clean(payload.body.toString("utf8")) || tags.album;
    else if (entry.type === "covr" && !tags.picture && payload.body.length <= MAX_PICTURE) {
      const mime = payload.flags === 14 ? "image/png" : "image/jpeg";
      tags.picture = { mime, data: payload.body };
    }
  }

  return tags;
}

/* ----------------------------------------------------------
   entry
   ---------------------------------------------------------- */

export async function readTags(file: string): Promise<Tags> {
  let buffer: Buffer;
  try {
    buffer = await readHead(file);
  } catch {
    return {};
  }

  try {
    if (buffer.length > 10 && buffer.toString("latin1", 0, 3) === "ID3") {
      return parseId3v2(buffer);
    }
    if (buffer.length > 4 && buffer.toString("latin1", 0, 4) === "fLaC") {
      return parseFlac(buffer);
    }
    if (buffer.length > 12 && buffer.toString("latin1", 4, 8) === "ftyp") {
      return parseMp4(buffer);
    }
  } catch {
    // a truncated or malformed tag block is a missing tag, not a crash
  }

  return {};
}
