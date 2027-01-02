/**
 * Frame actions (ActionScript) in pre-CS5 binary FLA timeline streams.
 *
 * A CPicFrame stores its label and its script as Flash strings in one record,
 * seen in Flash MX 2004's btnstrob.fla:
 *
 *   FF FF FF 3F ?? ??  <label: FF FE FF len UTF-16>
 *   ?? 00 00 00  01 00 00 00  ?? ?? ?? ??  00 00 00 00
 *   <script: FF FE FF len UTF-16 (len FF + u16 for long scripts)>
 *
 * Flash MX (JPEXS's v1-ui-mx.fla) writes the same record with 8-bit strings
 * (`<u8 len>`, or `FF <u16 len>` for long scripts) in place of both Flash
 * strings; a record uses one form for both.
 *
 * The label half is what `scanFrameLabels` in binary-native-timeline matches.
 * Other Flash versions may lay the record out differently; a record that does
 * not match is skipped, so those files simply keep no scripts.
 */
import { readAnsiStringAt, readStrictFlashStringAt, type FlashString } from './binary-flash-string';

export interface BinaryFrameScript {
  /** Offset of the frame record in the stream. */
  offset: number;
  script: string;
}

const HEAD = [0xff, 0xff, 0xff, 0x3f];
const MIDDLE = [0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00];

type StringReader = (data: Uint8Array, pos: number, long: boolean) => FlashString | null;

// Flash MX 2004 and later: UTF-16 Flash strings.
const readUtf16: StringReader = (data, pos, long) =>
  readStrictFlashStringAt(data, pos, long
    ? { allowEmpty: true, allowExtended: true, maxChars: 65535 }
    : { allowEmpty: true, maxChars: 255 });

// Flash MX: 8-bit strings. A label is one line; a script may span many.
const readAnsi: StringReader = (data, pos, long) =>
  readAnsiStringAt(data, pos, long
    ? { allowEmpty: true, allowLong: true, allowLineBreaks: true }
    : { allowEmpty: true, maxChars: 254 });

/** Every non-empty frame script in a `Page N` / `Symbol N` stream, in stream order. */
export function scanFrameScripts(data: Uint8Array): BinaryFrameScript[] {
  const scripts: BinaryFrameScript[] = [];
  for (let i = 0; i + 12 <= data.length; i++) {
    if (HEAD.some((value, j) => data[i + j] !== value)) continue;
    for (const read of [readUtf16, readAnsi]) {
      const label = read(data, i + 6, false);
      if (!label) continue;
      const mid = label.end;
      if (mid + 16 > data.length) continue;
      if (MIDDLE.some((value, j) => data[mid + 1 + j] !== value)) continue;
      if (data[mid + 12] | data[mid + 13] | data[mid + 14] | data[mid + 15]) continue;
      const script = read(data, mid + 16, true);
      if (!script) continue;
      const text = script.value.trim();
      if (text) scripts.push({ offset: i, script: text });
      i = script.end - 1;
      break;
    }
  }
  return scripts;
}

/**
 * Which layer each script belongs to, for a timeline read without per-frame
 * attribution: the first layer whose record comes after the script (a layer's
 * frames precede its name). `layerOffsets` are the layer records' offsets in
 * stream order. Returns one joined script per layer index.
 */
export function scriptsByLayer(scripts: BinaryFrameScript[], layerOffsets: number[]): Map<number, string> {
  const byLayer = new Map<number, string>();
  for (const { offset, script } of scripts) {
    const layer = layerOffsets.findIndex((layerOffset) => layerOffset > offset);
    if (layer < 0) continue;
    const previous = byLayer.get(layer);
    byLayer.set(layer, previous ? `${previous}\n${script}` : script);
  }
  return byLayer;
}
