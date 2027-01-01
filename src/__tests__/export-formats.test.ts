import { describe, it, expect } from 'vitest';
import { availableExportFormats, detectExportCapabilities } from '../export-formats';

const sorted = (s: Set<string>) => [...s].sort();

describe('availableExportFormats', () => {
  const all = { webCodecs: true, offscreenCanvas: true };

  it('offers every format for an animation in a full-featured browser', () => {
    expect(sorted(availableExportFormats(true, all))).toEqual(
      ['gif', 'mp4', 'png-frame', 'png-sequence', 'sprite-sheet', 'svg', 'webm']
    );
  });

  it('offers PNG and SVG of the frame for a single-frame document', () => {
    expect(sorted(availableExportFormats(false, all))).toEqual(['png-frame', 'svg']);
  });

  it('keeps raster formats without WebCodecs, dropping only MP4 and WebM', () => {
    expect(sorted(availableExportFormats(true, { webCodecs: false, offscreenCanvas: true }))).toEqual(
      ['gif', 'png-frame', 'png-sequence', 'sprite-sheet', 'svg']
    );
  });

  it('still offers SVG when the browser has no OffscreenCanvas', () => {
    expect(sorted(availableExportFormats(true, { webCodecs: false, offscreenCanvas: false }))).toEqual(['svg']);
  });
});

describe('detectExportCapabilities', () => {
  it('reports what this browser supports', () => {
    // The test browser (Chromium) has both.
    expect(detectExportCapabilities()).toEqual({ webCodecs: true, offscreenCanvas: true });
  });
});
