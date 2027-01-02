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
 * The label half is what `scanFrameLabels` in binary-native-timeline matches.
 * Other Flash versions may lay the record out differently; a record that does
 * not match is skipped, so those files simply keep no scripts.
 */
import { readStrictFlashStringAt } from './binary-flash-string';

export interface BinaryFrameScript {
  /** Offset of the frame record in the stream. */
  offset: number;
  script: string;
}

const HEAD: [number, number][] = [[0, 0xff], [1, 0xff], [2, 0xff], [3, 0x3f], [6, 0xff], [7, 0xfe], [8, 0xff]];
const MIDDLE = [0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00];

/** Every non-empty frame script in a `Page N` / `Symbol N` stream, in stream order. */
export function scanFrameScripts(data: Uint8Array): BinaryFrameScript[] {
  const scripts: BinaryFrameScript[] = [];
  for (let i = 0; i + 12 <= data.length; i++) {
    if (HEAD.some(([pos, value]) => data[i + pos] !== value)) continue;
    const label = readStrictFlashStringAt(data, i + 6, { allowEmpty: true, maxChars: 255 });
    if (!label) continue;
    const mid = label.end;
    if (mid + 16 > data.length) continue;
    if (MIDDLE.some((value, j) => data[mid + 1 + j] !== value)) continue;
    if (data[mid + 12] | data[mid + 13] | data[mid + 14] | data[mid + 15]) continue;
    const script = readStrictFlashStringAt(data, mid + 16, { allowEmpty: true, allowExtended: true, maxChars: 65535 });
    if (!script) continue;
    const text = script.value.trim();
    if (text) scripts.push({ offset: i, script: text });
    i = script.end - 1;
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
