import { isWebCodecsSupported } from './video-exporter';

/** Export formats offered in the export dialog (the radio values in index.html). */
export type ExportFormat =
  | 'mp4'
  | 'webm'
  | 'png-sequence'
  | 'png-frame'
  | 'svg'
  | 'gif'
  | 'sprite-sheet';

export interface ExportCapabilities {
  /** VideoEncoder/AudioEncoder/VideoFrame/OffscreenCanvas: needed for MP4 and WebM. */
  webCodecs: boolean;
  /** OffscreenCanvas: needed for every raster export (PNG, GIF, sprite sheet). */
  offscreenCanvas: boolean;
}

export function detectExportCapabilities(): ExportCapabilities {
  return {
    webCodecs: isWebCodecsSupported(),
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
  };
}

/**
 * Which export formats work for a document in this browser. Only MP4 and
 * WebM need WebCodecs; the other raster formats need OffscreenCanvas and SVG
 * needs nothing. Formats that only make sense for an animation (video, GIF,
 * PNG sequence, sprite sheet) are left out for a single-frame document, which
 * can still be exported as a PNG or SVG of its one frame.
 */
export function availableExportFormats(
  multipleFrames: boolean,
  caps: ExportCapabilities
): Set<ExportFormat> {
  const formats = new Set<ExportFormat>(['svg']);
  if (caps.offscreenCanvas) {
    formats.add('png-frame');
    if (multipleFrames) {
      formats.add('png-sequence');
      formats.add('gif');
      formats.add('sprite-sheet');
    }
  }
  if (caps.webCodecs && multipleFrames) {
    formats.add('mp4');
    formats.add('webm');
  }
  return formats;
}
