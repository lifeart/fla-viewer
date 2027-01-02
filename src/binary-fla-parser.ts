/**
 * Parser for pre-CS5 *binary* `.fla` files (GitHub issue #8).
 *
 * Unlike CS5+ FLAs (ZIP archives containing XFL/XML), Flash 5 .. CS4 saved
 * `.fla` files as OLE2 compound documents whose streams hold MFC `CArchive`
 * object trees. This module reads the OLE2 container (via {@link OLE2File})
 * and extracts the document-level data the format reliably yields:
 *
 *   - background color + frame rate  (binary pattern in the `Contents` stream)
 *   - stage width/height             (HTML publish-settings strings)
 *   - the symbol library table       (symbol number → name + type)
 *
 * The extraction logic mirrors the reverse-engineered fla-decoder reference
 * (https://github.com/eddiemoore/fla-decoder), specifically
 * `scripts/extract_library.py` and `scripts/extract_all.py`, and is validated
 * byte-for-byte against real Flash MX 2004 sample FLAs (see
 * `src/__tests__/binary-fla-parser.test.ts`).
 *
 * NEW (issue #8 shape geometry): per-stream vector SHAPE geometry is decoded —
 * see {@link ./binary-shape-decoder}. The CPicShape fill/stroke styles and edge
 * stream are read and converted to pixel-space PathCommands, so library symbols
 * render real artwork instead of empty placeholders.
 *
 * NEW (issue #8 instance placement): symbol-INSTANCE placements are now decoded
 * too — see {@link ./binary-instance-decoder}. A scene's stage holds symbol
 * instances (a library reference + a transform matrix), not inline art; those
 * placements are recovered and emitted as `SymbolInstance` elements referencing
 * the decoded library symbols, so a scene that places a symbol composites its
 * artwork ONTO THE STAGE instead of showing an empty stage.
 *
 * NEW (issue #8 timeline attribution): per-LAYER / per-FRAME attribution is now
 * decoded for streams whose `CPicPage → CPicLayer → CPicFrame` tree walks
 * cleanly — see {@link ./binary-timeline-decoder}. A keyframe's SPAN (Flash
 * "duration") is `CPicFrame.field_18c`; the frame INDEX is positional (each
 * keyframe starts where the previous ended). Recovered shapes/instances (which
 * carry their stream offsets) are attributed to the keyframe whose byte range
 * contains them, so a multi-keyframe scene/clip animates instead of showing one
 * overlaid frame. The walk is CONFIDENCE-GATED: when it cannot cleanly decode a
 * stream (legacy schema, desync), the stream keeps the single-frame fallback
 * below — no regression.
 *
 * What is still NOT decoded here: tweens (motion/shape interpolation), frame
 * labels, sounds, and per-frame placement matrices for instances inside a
 * movie-clip frame (the instance's matrix is recovered by the scanner, but
 * Flash's per-frame placement-matrix table — FUN_8f9570 — is not). Streams that
 * fail the confidence gate still composite all recovered content into one frame.
 * We never silently swallow errors (project rule).
 */
import { scanFrameScripts, scriptsByLayer, type BinaryFrameScript } from './binary-frame-scripts';
import { OLE2File } from './ole2-reader';
import {
  collectFlashStrings,
  decodeUtf16Le,
  readFlashStringAt,
} from './binary-flash-string';
import {
  extractLayers,
  extractLayerRecords,
  FOLDER_NAME,
  type BinaryLayerInfo,
  type BinaryLayerType,
} from './binary-fla-structure';
import {
  decodeStreamShapes,
  type DecodedShape,
} from './binary-shape-decoder';
import {
  dedupeInstances,
  instanceSymbolType,
  scanForInstances,
  type DecodedInstance,
} from './binary-instance-decoder';
import {
  attributeToFrames,
  decodeStreamTimeline,
  type DecodedStreamTimeline,
} from './binary-timeline-decoder';
import { decodeNativeStreamTimeline } from './binary-native-timeline';
import type {
  FLADocument,
  Frame,
  Layer,
  Shape,
  SoundItem,
  Symbol,
  SymbolInstance,
  Timeline,
} from './types';

export type BinarySymbolType = 'graphic' | 'button' | 'movieclip' | 'unknown';

export interface BinaryLibraryEntry {
  /** OLE2 stream number (the N in "Symbol N"). */
  symbolNumber: number;
  /** Library display name. */
  name: string;
  /** Symbol kind decoded from the type byte after the name. */
  symbolType: BinarySymbolType;
}

export interface StreamScripts {
  scripts: BinaryFrameScript[];
  layerOffsets: number[];
}

function streamScripts(streamData: Uint8Array): StreamScripts | null {
  const scripts = scanFrameScripts(streamData);
  if (scripts.length === 0) return null;
  return { scripts, layerOffsets: extractLayerRecords(streamData).map((record) => record.offset) };
}

export interface BinaryFLAInfo {
  width: number;
  height: number;
  frameRate: number;
  backgroundColor: string;
  /** Stream names found in the OLE2 container (Contents, Page N, Symbol N…). */
  streams: string[];
  /** Decoded symbol library table. */
  library: BinaryLibraryEntry[];
  /** True when stage dimensions came from publish settings (else defaults). */
  dimensionsFromPublishSettings: boolean;
  /**
   * Layer list decoded from each scene's `Page N` stream. The N (scene number)
   * maps to the OLE2 stream `Page N`. Layers are RELIABLE (name/type/locked/
   * visible); frame content is not decoded (see binary-fla-structure docstring).
   */
  scenes: { scene: number; layers: BinaryLayerInfo[] }[];
  /** Layer list decoded from each `Symbol N` stream, keyed by symbol number. */
  symbolLayers: Map<number, BinaryLayerInfo[]>;
  /**
   * Frame scripts found in each scene / symbol stream, with the stream offsets
   * of its layer records (to attribute a script to its layer without a
   * per-frame timeline). Keyed by scene / symbol number; streams without
   * scripts are absent.
   */
  sceneScripts?: Map<number, StreamScripts>;
  symbolScripts?: Map<number, StreamScripts>;
  /**
   * Vector shapes decoded from each scene's `Page N` stream (issue #8 shape
   * geometry), keyed by scene number. Located by the CPicShape recovery
   * scanner (see {@link ./binary-shape-decoder}); each shape carries its own
   * matrix so the renderer places it on the stage.
   */
  sceneShapes: Map<number, Shape[]>;
  /** Vector shapes decoded from each `Symbol N` stream, keyed by symbol number. */
  symbolShapes: Map<number, Shape[]>;
  /**
   * The same decoded shapes WITH their stream byte offsets, in stream order, so
   * per-frame timeline attribution ({@link ./binary-timeline-decoder}) can map
   * each shape to its keyframe. Keyed by scene / symbol number.
   */
  sceneShapesDecoded: Map<number, DecodedShape[]>;
  symbolShapesDecoded: Map<number, DecodedShape[]>;
  /**
   * Confident per-LAYER / per-FRAME timeline structure for streams whose
   * `CPicPage → CPicLayer → CPicFrame` tree decodes cleanly (issue #8 timeline
   * attribution). Absent when the structural walk was not confident — the
   * caller then keeps the single-frame fallback. Keyed by scene / symbol number.
   */
  sceneTimelines: Map<number, DecodedStreamTimeline>;
  symbolTimelines: Map<number, DecodedStreamTimeline>;
  /**
   * Symbol-instance PLACEMENTS recovered from each scene's `Page N` stream
   * (issue #8 instance placement), keyed by scene number. Each placement
   * references a library item (by `mediaRef`) and carries its matrix, so the
   * renderer composites the library symbol onto the stage. Located by the
   * instance recovery scanner (see {@link ./binary-instance-decoder}).
   */
  sceneInstances: Map<number, DecodedInstance[]>;
  /** Symbol-instance placements recovered from each `Symbol N` stream. */
  symbolInstances: Map<number, DecodedInstance[]>;
  /** Sounds from the `CMediaSound` records, keyed by media number (N of `Media N`). */
  sounds: Map<number, BinarySound>;
}

/** A sound library item whose audio lives in the OLE2 stream `Media N`. */
export interface BinarySound {
  mediaNumber: number;
  /** Display name (the imported file's name, e.g. "song.wav"). */
  name: string;
  /** OLE2 stream holding the audio bytes. */
  stream: string;
  codec: 'pcm' | 'mp3';
  sampleRate: number;
  bitDepth: number;
  channels: number;
  sampleCount: number;
}

const SYMBOL_TYPE_NAMES: Record<number, BinarySymbolType> = {
  0: 'graphic',
  1: 'button',
  2: 'movieclip',
};

/** Find the first index >= `from` where `needle` occurs in `hay`, or -1. */
function indexOf(hay: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Return the scene number for an OLE2 stream name, or null. Handles both the
 * `Page N` (Flash 5..MX 2004) and `P N <timestamp>` (Flash 8 / CS3+) naming.
 */
function parseSceneStreamNumber(name: string): number | null {
  const m = /^(?:Page|P) (\d+)(?: \d+)?$/.exec(name);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Return the symbol number for an OLE2 stream name, or null. Handles both the
 * `Symbol N` and `S N <timestamp>` naming.
 */
function parseSymbolStreamNumber(name: string): number | null {
  const m = /^(?:Symbol|S) (\d+)(?: \d+)?$/.exec(name);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Extract the symbol library table from the `Contents` stream.
 * Mirrors fla-decoder `extract_library.extract_library_table`: each library
 * record holds a `"Symbol N"` MFC CString (u8 charlen + UTF-16LE) followed,
 * within ~100 bytes, by a `FF FE FF` Flash string with the library name and
 * then `u32 id + u8 type`.
 */
function extractLibrary(contents: Uint8Array): BinaryLibraryEntry[] {
  // UTF-16LE bytes for "Symbol " (prefix of every library item's CString).
  const symbolPrefix = new Uint8Array([
    0x53, 0x00, 0x79, 0x00, 0x6d, 0x00, 0x62, 0x00, 0x6f, 0x00, 0x6c, 0x00,
    0x20, 0x00,
  ]);
  // Keyed by symbol number. A symbol can appear in more than one library
  // record (Flash writes both a movieclip placeholder and the resolved entry
  // for auto-named items like "Symbol 1"); the LAST record written is the
  // authoritative one, matching the fla-decoder reference's dict-overwrite.
  const byNumber = new Map<number, BinaryLibraryEntry>();
  let pos = 0;
  while (pos < contents.length) {
    const idx = indexOf(contents, symbolPrefix, pos);
    if (idx < 0) break;
    // The MFC CString length (chars) is the byte immediately before the text.
    const strLen = idx > 0 ? contents[idx - 1] : 0;
    if (strLen > 0 && idx + strLen * 2 <= contents.length) {
      const s = decodeUtf16Le(contents, idx, strLen * 2);
      const m = /^Symbol (\d+)$/.exec(s);
      if (m) {
        const symNum = parseInt(m[1], 10);
        const strEnd = idx + strLen * 2;
        // Search forward for the FF FE FF library-name string.
        let search = strEnd;
        const limit = Math.min(contents.length - 4, strEnd + 100);
        while (search < limit) {
          const str = readFlashStringAt(contents, search);
          // Skip path-like strings (folders / import paths).
          if (str && !str.value.includes('/') && !str.value.startsWith('.\\')) {
            let symbolType: BinarySymbolType = 'unknown';
            if (str.end + 5 <= contents.length) {
              const typeByte = contents[str.end + 4];
              symbolType = SYMBOL_TYPE_NAMES[typeByte] ?? 'unknown';
            }
            byNumber.set(symNum, {
              symbolNumber: symNum,
              name: str.value,
              symbolType,
            });
            break;
          }
          search += 1;
        }
      }
    }
    pos = idx + 1;
  }
  return [...byNumber.values()].sort(
    (a, b) => a.symbolNumber - b.symbolNumber
  );
}

/** SWF-style sound rates, indexed by bits 2-3 of the CMediaSound format byte. */
const SOUND_RATES = [5512, 11025, 22050, 44100];

/**
 * Decode the `CMediaSound` records in `Contents`. Each record starts with its
 * stream name as a u8-length UTF-16 string (`07 "Media 1"`), then the display
 * name (`FF FE FF <len> <UTF-16>`), and ends with a footer
 * `00 0A <format> 00 <u32 sampleCount>`. The format byte is laid out like the
 * SWF sound header: bit 0 stereo, bit 1 16-bit, bits 2-3 rate index (a real
 * Flash 8 file's 0x0E = 44.1 kHz 16-bit mono; its Media stream is exactly
 * sampleCount × 2 bytes). A record is only accepted when its stream holds MP3
 * (sniffed) or exactly the PCM byte count the footer declares — other codecs
 * (ADPCM, Nellymoser) are reported and skipped, never guessed at.
 */
function extractSounds(
  contents: Uint8Array,
  ole: OLE2File
): Map<number, BinarySound> {
  const sounds = new Map<number, BinarySound>();
  // Sounds are keyed by name downstream (doc.sounds, frame.sound.name), so two
  // records sharing a display name would collide; disambiguate with the stream.
  const usedNames = new Set<string>();
  for (let p = 0; p + 20 < contents.length; p++) {
    const len = contents[p];
    if (len < 7 || len > 12) continue;
    // Cheap pre-check for UTF-16 "M" before decoding.
    if (contents[p + 1] !== 0x4d || contents[p + 2] !== 0x00) continue;
    const nameEnd = p + 1 + len * 2;
    if (nameEnd + 4 > contents.length) continue;
    const stream = decodeUtf16Le(contents, p + 1, len * 2);
    const m = /^Media (\d+)$/.exec(stream);
    if (!m || !ole.hasStream(stream)) continue;
    const display = readFlashStringAt(contents, nameEnd, { allowEmpty: true });
    if (!display) continue;
    const name = display.value;
    const displayEnd = display.end;

    let footer = -1;
    for (let j = displayEnd; j + 8 <= contents.length && j < displayEnd + 600; j++) {
      if (contents[j] === 0x00 && contents[j + 1] === 0x0a && contents[j + 3] === 0x00) {
        footer = j;
        break;
      }
    }
    if (footer < 0) continue;
    const format = contents[footer + 2];
    const sampleCount =
      (contents[footer + 4] |
      (contents[footer + 5] << 8) |
      (contents[footer + 6] << 16) |
      (contents[footer + 7] << 24)) >>> 0;
    const channels = format & 1 ? 2 : 1;
    const bitDepth = format & 2 ? 16 : 8;
    const sampleRate = SOUND_RATES[(format >> 2) & 3];

    let data: Uint8Array;
    try {
      data = ole.readStream(stream);
    } catch (err) {
      console.warn(`binary-fla: sound "${name}" (${stream}) unreadable, skipped:`, err);
      continue;
    }
    const isMp3 =
      (data[0] === 0xff && (data[1] & 0xe0) === 0xe0) ||
      (data[0] === 0x49 && data[1] === 0x44 && data[2] === 0x33);
    const pcmBytes = sampleCount * channels * (bitDepth / 8);
    if (!isMp3 && data.length !== pcmBytes) {
      console.warn(
        `binary-fla: sound "${name}" (${stream}) is neither MP3 nor ` +
          `${pcmBytes}-byte PCM (${data.length} bytes); codec not supported, skipped`
      );
      continue;
    }
    const mediaNumber = parseInt(m[1], 10);
    let uniqueName = name || stream;
    if (usedNames.has(uniqueName)) uniqueName = `${uniqueName} (${stream})`;
    usedNames.add(uniqueName);
    sounds.set(mediaNumber, {
      mediaNumber,
      name: uniqueName,
      stream,
      codec: isMp3 ? 'mp3' : 'pcm',
      sampleRate,
      bitDepth,
      channels,
      sampleCount,
    });
    p = footer;
  }
  return sounds;
}

/**
 * Sound recovery is best-effort: a corrupt sound stream (e.g. a looping FAT
 * chain) must not fail an otherwise readable file, so drop sounds instead.
 */
function extractSoundsSafely(
  contents: Uint8Array,
  ole: OLE2File
): Map<number, BinarySound> {
  try {
    return extractSounds(contents, ole);
  } catch (err) {
    console.warn('binary-fla: could not read sounds; continuing without them:', err);
    return new Map();
  }
}

/**
 * The stage rectangle (4×s32 twips: left, right, top, bottom) sits this many
 * bytes before the background-color record. Observed identically in a real
 * MX 2004 file (600×300) and a real Flash 8 file (720×480); in both the HTML
 * publish-setting Width/Height strings were stale (550×400), so this rect is
 * the authoritative stage size.
 */
const STAGE_RECT_BEFORE_COLOR = 53;

function extractStageRect(
  dv: DataView,
  at: number
): { width?: number; height?: number } {
  if (at < 0 || at + 16 > dv.byteLength) return {};
  const left = dv.getInt32(at, true);
  const right = dv.getInt32(at + 4, true);
  const top = dv.getInt32(at + 8, true);
  const bottom = dv.getInt32(at + 12, true);
  const width = (right - left) / 20;
  const height = (bottom - top) / 20;
  // Flash stage limits: 1..8192 px (whole pixels).
  const ok = (v: number) => Number.isInteger(v) && v >= 1 && v <= 8192;
  if (left !== 0 || top !== 0 || !ok(width) || !ok(height)) return {};
  return { width, height };
}

/**
 * Extract background color + frame rate from the binary RGBA/RGBA/u16/u16
 * pattern in `Contents` (fla-decoder extract_all.py): two RGBA quads (both
 * with alpha 0xFF), a u16 zero pad, then the frame rate as a u16 in 10..60.
 */
function extractColorAndFrameRate(contents: Uint8Array): {
  backgroundColor?: string;
  frameRate?: number;
  width?: number;
  height?: number;
} {
  const dv = new DataView(
    contents.buffer,
    contents.byteOffset,
    contents.byteLength
  );
  for (let ci = 100; ci < contents.length - 14; ci++) {
    const a1 = contents[ci + 3];
    const a2 = contents[ci + 7];
    if (a1 !== 0xff || a2 !== 0xff) continue;
    const pad = dv.getUint16(ci + 8, true);
    const fps = dv.getUint16(ci + 10, true);
    if (pad === 0 && fps >= 10 && fps <= 60) {
      const r = contents[ci];
      const g = contents[ci + 1];
      const b = contents[ci + 2];
      const hex = (n: number) => n.toString(16).padStart(2, '0');
      return {
        backgroundColor: `#${hex(r)}${hex(g)}${hex(b)}`,
        frameRate: fps,
        ...extractStageRect(dv, ci - STAGE_RECT_BEFORE_COLOR),
      };
    }
  }
  return {};
}

/**
 * Extract stage dimensions from the HTML publish-settings strings (keys
 * "…Html…::Width" / "::Height" with a numeric value string immediately after).
 */
function extractDimensions(
  strings: string[]
): { width?: number; height?: number } {
  const out: { width?: number; height?: number } = {};
  for (let i = 0; i < strings.length - 1; i++) {
    const key = strings[i];
    const val = strings[i + 1];
    if (key.endsWith('::Width') && key.includes('Html') && /^\d+$/.test(val)) {
      out.width = parseInt(val, 10);
    }
    if (key.endsWith('::Height') && key.includes('Html') && /^\d+$/.test(val)) {
      out.height = parseInt(val, 10);
    }
  }
  return out;
}

/**
 * Read a binary FLA's OLE2 container and extract document-level info.
 * Throws (never silently fails) if the `Contents` stream is missing — that
 * would mean the file is not a recognizable binary FLA.
 */
export function extractBinaryFLAInfo(bytes: Uint8Array): BinaryFLAInfo {
  const ole = new OLE2File(bytes);
  const streams = ole.listStreams().map((s) => s.name);

  if (!ole.hasStream('Contents')) {
    throw new Error(
      'Binary FLA is missing its "Contents" stream; cannot read document data. ' +
        `Streams present: ${streams.join(', ') || '(none)'}`
    );
  }

  const contents = ole.readStream('Contents');
  const strings = collectFlashStrings(contents);

  const {
    backgroundColor,
    frameRate,
    width: stageWidth,
    height: stageHeight,
  } = extractColorAndFrameRate(contents);
  const dims = extractDimensions(strings);
  const library = extractLibrary(contents);

  // ── Decode the layer structure of every scene (`Page N`) and library item
  // (`Symbol N`) stream. Only the layer list is reliably decodable (see
  // binary-fla-structure.ts); frame content is intentionally not read.
  const scenes: { scene: number; layers: BinaryLayerInfo[] }[] = [];
  const symbolLayers = new Map<number, BinaryLayerInfo[]>();
  const sceneShapes = new Map<number, Shape[]>();
  const symbolShapes = new Map<number, Shape[]>();
  const sceneShapesDecoded = new Map<number, DecodedShape[]>();
  const symbolShapesDecoded = new Map<number, DecodedShape[]>();
  const sceneInstances = new Map<number, DecodedInstance[]>();
  const symbolInstances = new Map<number, DecodedInstance[]>();
  const sceneTimelines = new Map<number, DecodedStreamTimeline>();
  const symbolTimelines = new Map<number, DecodedStreamTimeline>();
  const sceneScripts = new Map<number, StreamScripts>();
  const symbolScripts = new Map<number, StreamScripts>();
  for (const name of streams) {
    // Scene streams are named `Page N` (Flash 5..MX 2004) or `P N <timestamp>`
    // (Flash 8 / CS3+); symbol streams `Symbol N` or `S N <timestamp>`. Both
    // are the same MFC object tree — only the OLE2 stream label differs.
    const pageNum = parseSceneStreamNumber(name);
    if (pageNum !== null) {
      const streamData = ole.readStream(name);
      scenes.push({ scene: pageNum, layers: extractLayers(streamData) });
      const pageScripts = streamScripts(streamData);
      if (pageScripts) sceneScripts.set(pageNum, pageScripts);
      const decoded = decodeStreamShapes(streamData).decoded;
      if (decoded.length > 0) {
        sceneShapes.set(pageNum, decoded.map((d) => d.shape));
        sceneShapesDecoded.set(pageNum, decoded);
      }
      const insts = scanForInstances(streamData);
      const deduped = dedupeInstances(insts);
      if (deduped.length > 0) sceneInstances.set(pageNum, deduped);
      // Attribution uses the UN-deduped placements (deduping would discard the
      // per-keyframe copies needed to tell frames apart); the dedupe above is
      // only for the single-frame fallback.
      const tl = decodeTimeline(streamData);
      if (tl) sceneTimelines.set(pageNum, tl);
      if (tl && insts.length > 0) sceneInstances.set(pageNum, insts);
      continue;
    }
    const symNum = parseSymbolStreamNumber(name);
    if (symNum !== null) {
      const streamData = ole.readStream(name);
      symbolLayers.set(symNum, extractLayers(streamData));
      const symScripts = streamScripts(streamData);
      if (symScripts) symbolScripts.set(symNum, symScripts);
      const decoded = decodeStreamShapes(streamData).decoded;
      if (decoded.length > 0) {
        symbolShapes.set(symNum, decoded.map((d) => d.shape));
        symbolShapesDecoded.set(symNum, decoded);
      }
      const insts = scanForInstances(streamData);
      const deduped = dedupeInstances(insts);
      if (deduped.length > 0) symbolInstances.set(symNum, deduped);
      const tl = decodeTimeline(streamData);
      if (tl) symbolTimelines.set(symNum, tl);
      if (tl && insts.length > 0) symbolInstances.set(symNum, insts);
    }
  }
  scenes.sort((a, b) => a.scene - b.scene);

  return {
    // Flash's default stage is 550×400 @ 24fps on a white stage — apply these
    // as fallbacks when a value could not be recovered.
    width: stageWidth ?? dims.width ?? 550,
    height: stageHeight ?? dims.height ?? 400,
    frameRate: frameRate ?? 24,
    backgroundColor: backgroundColor ?? '#FFFFFF',
    streams,
    library,
    dimensionsFromPublishSettings:
      dims.width !== undefined && dims.height !== undefined,
    scenes,
    symbolLayers,
    ...(sceneScripts.size > 0 && { sceneScripts }),
    ...(symbolScripts.size > 0 && { symbolScripts }),
    sceneShapes,
    symbolShapes,
    sceneShapesDecoded,
    symbolShapesDecoded,
    sceneInstances,
    symbolInstances,
    sceneTimelines,
    symbolTimelines,
    sounds: extractSoundsSafely(contents, ole),
  };
}

/**
 * Structural timeline for one stream: the existing walker first, then the
 * CPic object walker ported from PR #45 for streams the first one rejects
 * (most CS3/CS4 files). Null when neither is confident.
 */
function decodeTimeline(streamData: Uint8Array): DecodedStreamTimeline | null {
  return decodeStreamTimeline(streamData) ?? decodeNativeStreamTimeline(streamData);
}

/**
 * Build a viewer {@link SymbolInstance} for one decoded placement, or null when
 * its `mediaRef` does not resolve to a known library symbol (we never fabricate
 * a placement for an unknown reference). `libraryByNumber` maps a library item
 * id to its display name (the key under which the symbol lives in
 * `FLADocument.symbols`).
 */
function buildSymbolInstance(
  inst: DecodedInstance,
  libraryByNumber: Map<number, BinaryLibraryEntry>
): SymbolInstance | null {
  const entry = libraryByNumber.get(inst.mediaRef);
  if (!entry) return null;
  // Prefer the library item's real kind; when the library type is unknown,
  // fall back to the kind implied by the placement's class.
  const symbolType: SymbolInstance['symbolType'] =
    entry.symbolType === 'unknown'
      ? instanceSymbolType(inst.className)
      : entry.symbolType;
  return {
    type: 'symbol',
    libraryItemName: entry.name,
    symbolType,
    matrix: inst.matrix,
    // The matrix tx/ty already place the instance; the transformation point is
    // metadata we cannot reliably recover from the binary frame, so use origin.
    transformationPoint: { x: 0, y: 0 },
    loop: symbolType === 'movieclip' ? 'loop' : 'play once',
  };
}

/**
 * Convert decoded placements into viewer {@link SymbolInstance}s, dropping any
 * whose `mediaRef` does not resolve to a library symbol.
 */
function buildSymbolInstances(
  insts: DecodedInstance[],
  libraryByNumber: Map<number, BinaryLibraryEntry>
): SymbolInstance[] {
  const out: SymbolInstance[] = [];
  for (const inst of insts) {
    const built = buildSymbolInstance(inst, libraryByNumber);
    if (built) out.push(built);
  }
  return out;
}

/** Map a decoded binary layer type to the viewer's narrower Layer.layerType. */
function toViewerLayerType(
  t: BinaryLayerType
): Layer['layerType'] {
  // The viewer's Layer.layerType union is exactly these values.
  switch (t) {
    case 'guide':
      return 'guide';
    case 'folder':
      return 'folder';
    case 'mask':
      return 'mask';
    case 'masked':
      return 'masked';
    default:
      return 'normal';
  }
}

/**
 * Build viewer {@link Layer}s from the reliably-decoded binary layer list.
 * Each layer carries its real name / type / locked / visible state.
 *
 * Frame-by-frame timeline attribution (which keyframe of which layer a given
 * piece of content belongs to) is still NOT decoded — CPicFrame's schema-gated
 * tail is unparsed (see {@link ./binary-fla-structure} and
 * {@link ./binary-instance-decoder}). Two STREAM-level recovery scanners,
 * however, reliably locate content carrying its own matrix:
 *   - the CPicShape scanner ({@link ./binary-shape-decoder}) → inline `Shape`s;
 *   - the placement scanner ({@link ./binary-instance-decoder}) →
 *     `SymbolInstance`s referencing library symbols.
 *
 * Because that per-layer/per-frame attribution is unavailable, all recovered
 * content for a stream is composited into ONE frame; shapes are drawn first,
 * then instances on top, each carrying its own matrix so it lands at the right
 * place on the stage. The decoded layer stack (names / types / locked / visible
 * flags) is preserved untouched — we do NOT overwrite a layer's decoded flags.
 *
 * The content is hosted on the first decoded layer that the renderer will
 * actually draw (visible + not guide/folder). If NO decoded layer qualifies
 * (e.g. the only real layer decoded as hidden, or a stream whose layer records
 * were not recovered), a synthetic always-visible "normal" layer is appended to
 * carry the content — otherwise the recovered artwork would be silently dropped
 * by the renderer's hidden/reference-layer skip. Guide / folder layers are
 * marked as reference layers (never rendered).
 */
function buildLayers(
  binaryLayers: BinaryLayerInfo[],
  shapes: Shape[] = [],
  instances: SymbolInstance[] = [],
  scripts?: StreamScripts
): { layers: Layer[]; referenceLayers: Set<number> } {
  const layerScripts = scripts ? scriptsByLayer(scripts.scripts, scripts.layerOffsets) : new Map<number, string>();
  const referenceLayers = new Set<number>();
  const content: (Shape | SymbolInstance)[] = [...shapes, ...instances];

  // Host the content on the first layer the renderer will draw (not a
  // guide/folder reference layer), else on the synthetic layer below.
  const renderable = (bl: BinaryLayerInfo) => {
    const t = toViewerLayerType(bl.layerType);
    return t !== 'guide' && t !== 'folder';
  };
  const hostLayerIndex = binaryLayers.findIndex(renderable);

  const layers: Layer[] = binaryLayers.map((bl, index) => {
    const layerType = toViewerLayerType(bl.layerType);
    if (layerType === 'guide' || layerType === 'folder') {
      referenceLayers.add(index);
    }
    const elements =
      index === hostLayerIndex && content.length > 0 ? [...content] : [];
    const actionScript = layerScripts.get(index);
    return {
      name: bl.name,
      color: '#4FFF4F',
      // Pre-CS5.5 Flash publishes hidden layers, so hidden-in-editor is not hidden-on-stage.
      visible: true,
      locked: bl.locked,
      outline: false,
      layerType,
      frames: [
        {
          index: 0,
          duration: 1,
          keyMode: 0,
          elements,
          ...(actionScript && { actionScript }),
        },
      ],
    };
  });

  // If there is content but no decoded layer the renderer would draw (all
  // hidden/guide/folder, or no layer records at all), host the content on a
  // synthetic always-visible "normal" layer so the artwork is not dropped.
  if (content.length > 0 && hostLayerIndex < 0) {
    layers.push({
      name: binaryLayers.length === 0 ? 'Layer 1' : 'Recovered Content',
      color: '#4FFF4F',
      visible: true,
      locked: false,
      outline: false,
      layerType: 'normal',
      frames: [{ index: 0, duration: 1, keyMode: 0, elements: [...content] }],
    });
  }
  return toTopFirst(layers, referenceLayers);
}

/**
 * Build viewer {@link Layer}s with REAL per-layer / per-frame attribution from a
 * confident structural timeline walk (issue #8 timeline attribution).
 *
 * For each decoded layer we emit one viewer layer whose `frames[]` are the
 * decoded keyframes (each with its positional `index` and `duration` span). The
 * already-recovered shapes/instances — which carry their stream byte offsets —
 * are attributed to the keyframe whose body byte-range contains them
 * ({@link attributeToFrames}), so the renderer's `findFrameAtIndex` shows the
 * right content as the playhead moves.
 *
 * Returns `null` (so the caller falls back to {@link buildLayers}) when NO
 * content could be attributed to any keyframe — that means the timeline walk
 * and the recovery scanners disagree about where content lives, and the safe
 * single-frame behaviour is preferable to an empty animated timeline. Content
 * that falls outside every keyframe range is hosted on the layer's FIRST
 * keyframe so nothing recovered is ever dropped.
 */
function buildAttributedLayers(
  timeline: DecodedStreamTimeline,
  decodedShapes: DecodedShape[],
  decodedInstances: DecodedInstance[],
  libraryByNumber: Map<number, BinaryLibraryEntry>,
  sounds: Map<number, BinarySound>,
  scripts?: StreamScripts
): { layers: Layer[]; referenceLayers: Set<number>; totalFrames: number } | null {
  const referenceLayers = new Set<number>();
  let attributedAny = false;
  const allKeyframes = timeline.layers.flatMap((l) => l.keyframes);
  const inAnyKeyframe = (offset: number) =>
    allKeyframes.some((kf) => offset >= kf.bodyStart && offset < kf.bodyEnd);
  // The binary layer record carries no reliable type byte (see
  // binary-fla-structure), so use the UI name prefix like extractLayers.
  const typeOf = (name: string): 'guide' | 'folder' | 'normal' =>
    name.startsWith('Guide: ') ? 'guide' : FOLDER_NAME.test(name) ? 'folder' : 'normal';
  // Orphan content goes on the first layer that is drawn: a guide or folder
  // is a reference layer, so content hosted there would never render. With
  // no drawn layer at all, a synthetic one is added below.
  const orphanHost = timeline.layers.findIndex((dl) => typeOf(dl.name) === 'normal');
  const isOrphan = (d: { bodyStart: number }) => !inAnyKeyframe(d.bodyStart);

  const layers: Layer[] = timeline.layers.map((dl, index) => {
    const layerType = typeOf(dl.name);
    if (layerType === 'guide' || layerType === 'folder') {
      referenceLayers.add(index);
    }

    const shapeBuckets = attributeToFrames(dl.keyframes, decodedShapes);
    const instBuckets = attributeToFrames(dl.keyframes, decodedInstances);

    const frames: Frame[] = dl.keyframes.map((kf, ki) => {
      const shapes = shapeBuckets.perKeyframe[ki].map((d) => d.shape);
      const instances = buildSymbolInstances(
        instBuckets.perKeyframe[ki],
        libraryByNumber
      );
      if (shapes.length > 0 || instances.length > 0) attributedAny = true;
      const frame: Frame = {
        index: kf.startIndex,
        duration: kf.duration,
        keyMode: 0,
        elements: [...shapes, ...instances] as Frame['elements'],
      };
      if (kf.motionTween) {
        frame.tweenType = 'motion';
        frame.acceleration = kf.acceleration ?? 0;
      }
      if (kf.label) {
        // Flash MX and earlier have no separate comment type: a label that
        // starts with "//" is a comment.
        const isComment = kf.label.startsWith('//');
        frame.label = isComment ? kf.label.slice(2).trim() : kf.label;
        frame.labelType = isComment ? 'comment' : 'name';
      }
      const sound = kf.soundRef ? sounds.get(kf.soundRef) : undefined;
      if (sound) {
        // The sync mode is not decoded from the binary frame record; 'event'
        // is Flash's default (and what the XFL parser assumes when absent).
        frame.sound = { name: sound.name, sync: 'event' };
      }
      const frameScripts = scripts?.scripts.filter((s) => s.offset >= kf.bodyStart && s.offset < kf.bodyEnd) ?? [];
      if (frameScripts.length > 0) frame.actionScript = frameScripts.map((s) => s.script).join('\n');
      return frame;
    });

    // Content that fell outside EVERY layer's keyframe ranges goes on the
    // first drawn layer's first keyframe (never drop recovered artwork). Content
    // owned by another layer is not an orphan here — hosting it on every layer
    // duplicated it across the whole timeline.
    const orphanShapes =
      index === orphanHost
        ? shapeBuckets.unattributed
            .filter((d) => !inAnyKeyframe(d.bodyStart))
            .map((d) => d.shape)
        : [];
    const orphanInstances =
      index === orphanHost
        ? buildSymbolInstances(
            instBuckets.unattributed.filter(
              (d) => !inAnyKeyframe(d.bodyStart)
            ),
            libraryByNumber
          )
        : [];
    if (orphanShapes.length > 0 || orphanInstances.length > 0) {
      if (frames.length === 0) {
        frames.push({ index: 0, duration: 1, keyMode: 0, elements: [] });
      }
      frames[0].elements.push(
        ...(orphanShapes as Frame['elements']),
        ...(orphanInstances as Frame['elements'])
      );
    }
    if (frames.length === 0) {
      frames.push({ index: 0, duration: 1, keyMode: 0, elements: [] });
    }

    return {
      name: dl.name,
      color: '#4FFF4F',
      // Pre-CS5.5 Flash publishes hidden layers, so hidden-in-editor is not hidden-on-stage.
      visible: true,
      locked: dl.locked,
      outline: false,
      layerType,
      frames,
    };
  });

  if (orphanHost < 0) {
    const orphanElements = [
      ...decodedShapes.filter(isOrphan).map((d) => d.shape),
      ...buildSymbolInstances(decodedInstances.filter(isOrphan), libraryByNumber),
    ] as Frame['elements'];
    if (orphanElements.length > 0) {
      // Stored-first = bottom; put it at the bottom of the stack.
      layers.unshift({
        name: 'Recovered Content',
        color: '#4FFF4F',
        visible: true,
        locked: false,
        outline: false,
        layerType: 'normal',
        frames: [{ index: 0, duration: 1, keyMode: 0, elements: orphanElements }],
      });
      const shifted = [...referenceLayers].map((i) => i + 1);
      referenceLayers.clear();
      shifted.forEach((i) => referenceLayers.add(i));
    }
  }

  if (!attributedAny) return null;
  return { ...toTopFirst(layers, referenceLayers), totalFrames: timeline.totalFrames };
}

/**
 * Binary FLAs store a timeline's layers BOTTOM-first; the viewer (like XFL)
 * expects TOP-first (layers[0] drawn last). Verified on a real Flash 8 file: its
 * first-stored layer holds a table that the exported movie draws BEHIND the
 * food on the second layer.
 */
function toTopFirst(
  layers: Layer[],
  referenceLayers: Set<number>
): { layers: Layer[]; referenceLayers: Set<number> } {
  const last = layers.length - 1;
  return {
    layers: [...layers].reverse(),
    referenceLayers: new Set([...referenceLayers].map((i) => last - i)),
  };
}


/**
 * Parse a binary FLA into a {@link FLADocument} the existing viewer/renderer
 * can consume.
 *
 * Decoded and populated: document properties, the symbol library, the LAYER
 * STRUCTURE of every scene and library item (names, types, locked/visible
 * flags), the vector SHAPE geometry of each symbol, and the symbol-INSTANCE
 * PLACEMENTS that compose a scene — each placement is emitted as a
 * `SymbolInstance` referencing a decoded library symbol with its transform
 * matrix, so a scene composites its symbols onto the stage. Per-LAYER /
 * per-FRAME attribution (issue #8 timeline) is decoded for streams that walk
 * cleanly: content lands in its real keyframe (index + duration) so the
 * timeline animates; streams that fail the confidence gate keep the
 * single-frame fallback. NOT decoded: tweens, frame labels, sounds, and
 * per-frame placement matrices. Nothing is fabricated: a placement whose
 * reference does not resolve is dropped.
 */
export function parseBinaryFLA(bytes: Uint8Array): FLADocument {
  const info = extractBinaryFLAInfo(bytes);

  // Library id (the N in "Symbol N") → entry, so a placement's `mediaRef`
  // resolves to the library item it references.
  const libraryByNumber = new Map<number, BinaryLibraryEntry>();
  for (const entry of info.library) libraryByNumber.set(entry.symbolNumber, entry);

  // Some FLAs (Flash 8 / CS3+ with NAMED library items) write a library table
  // we do not yet parse, so `info.library` is empty even though the `Symbol N`
  // streams carry decodable content. So that placements still resolve, we
  // synthesise a `"Symbol N"` library entry for every symbol stream number that
  // has decoded content (shapes / layers / nested placements) but no
  // library-table entry. The placement's `mediaRef` is exactly that stream
  // number, so this is a faithful reference — not a fabricated symbol.
  const contentStreamNumbers = new Set<number>([
    ...info.symbolShapes.keys(),
    ...info.symbolLayers.keys(),
    ...info.symbolInstances.keys(),
  ]);
  for (const num of contentStreamNumbers) {
    if (libraryByNumber.has(num)) continue;
    const hasShapes = (info.symbolShapes.get(num)?.length ?? 0) > 0;
    const hasInstances = (info.symbolInstances.get(num)?.length ?? 0) > 0;
    // Only synthesise when there is renderable content to reference.
    if (!hasShapes && !hasInstances) continue;
    libraryByNumber.set(num, {
      symbolNumber: num,
      name: `Symbol ${num}`,
      symbolType: 'unknown',
    });
  }

  // Build one stream's viewer timeline: prefer confident per-frame attribution
  // (issue #8 timeline), else the existing single-frame fallback (#22/#24).
  const buildStreamTimeline = (
    name: string,
    fallbackLayers: BinaryLayerInfo[],
    streamTimeline: DecodedStreamTimeline | undefined,
    decodedShapes: DecodedShape[],
    decodedInstances: DecodedInstance[],
    dedupedInstances: DecodedInstance[],
    scripts?: StreamScripts
  ): Timeline => {
    if (streamTimeline) {
      const attributed = buildAttributedLayers(
        streamTimeline,
        decodedShapes,
        decodedInstances,
        libraryByNumber,
        info.sounds,
        scripts
      );
      if (attributed) {
        return {
          name,
          layers: attributed.layers,
          totalFrames: attributed.totalFrames,
          referenceLayers: attributed.referenceLayers,
        };
      }
    }
    // Fallback: everything into one frame on a host layer (pre-issue-8 behaviour).
    const { layers, referenceLayers } = buildLayers(
      fallbackLayers,
      decodedShapes.map((d) => d.shape),
      buildSymbolInstances(dedupedInstances, libraryByNumber),
      scripts
    );
    return { name, layers, totalFrames: 1, referenceLayers };
  };

  const symbols = new Map<string, Symbol>();
  for (const entry of libraryByNumber.values()) {
    const symbolType =
      entry.symbolType === 'unknown' ? 'graphic' : entry.symbolType;
    const num = entry.symbolNumber;
    const timeline = buildStreamTimeline(
      entry.name,
      info.symbolLayers.get(num) ?? [],
      info.symbolTimelines.get(num),
      info.symbolShapesDecoded.get(num) ?? [],
      info.symbolInstances.get(num) ?? [],
      dedupeInstances(info.symbolInstances.get(num) ?? []),
      info.symbolScripts?.get(num)
    );
    const symbol: Symbol = {
      name: entry.name,
      itemID: `Symbol ${num}`,
      symbolType,
      timeline,
    };
    symbols.set(entry.name, symbol);
  }

  // One timeline per scene (`Page N`). If no scene streams were found, fall
  // back to a single empty "Scene 1" so the document still opens.
  const timelines: Timeline[] =
    info.scenes.length > 0
      ? info.scenes.map((s) =>
          buildStreamTimeline(
            `Scene ${s.scene}`,
            s.layers,
            info.sceneTimelines.get(s.scene),
            info.sceneShapesDecoded.get(s.scene) ?? [],
            info.sceneInstances.get(s.scene) ?? [],
            dedupeInstances(info.sceneInstances.get(s.scene) ?? []),
            info.sceneScripts?.get(s.scene)
          )
        )
      : [
          {
            name: 'Scene 1',
            layers: [],
            totalFrames: 1,
            referenceLayers: new Set<number>(),
          },
        ];

  return {
    width: info.width,
    height: info.height,
    frameRate: info.frameRate,
    backgroundColor: info.backgroundColor,
    timelines,
    symbols,
    bitmaps: new Map(),
    sounds: new Map(
      [...info.sounds.values()].map((s): [string, SoundItem] => [
        s.name,
        {
          name: s.name,
          href: s.stream,
          format: s.codec === 'mp3' ? 'mp3' : undefined,
          sampleCount: s.sampleCount,
          sampleRate: s.sampleRate,
          bitDepth: s.bitDepth,
          channels: s.channels,
        },
      ])
    ),
    videos: new Map(),
  };
}
