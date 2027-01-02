import { describe, it, expect } from 'vitest';
// Real Flash MX 2004 file (see binary-instance-decoder.test.ts): its scene's
// "Layer 1" keyframe carries an AS2 frame script.
import btnstrobUrl from './fixtures/btnstrob.fla?url';
import { OLE2File } from '../ole2-reader';
import { parseBinaryFLA } from '../binary-fla-parser';
import { scanFrameScripts, scriptsByLayer } from '../binary-frame-scripts';

async function loadBtnstrob(): Promise<Uint8Array> {
  const res = await fetch(btnstrobUrl);
  return new Uint8Array(await res.arrayBuffer());
}

function flashString(text: string): number[] {
  const out = [0xff, 0xfe, 0xff];
  if (text.length < 0xff) out.push(text.length);
  else out.push(0xff, text.length & 0xff, text.length >> 8);
  for (const ch of text) out.push(ch.charCodeAt(0) & 0xff, ch.charCodeAt(0) >> 8);
  return out;
}

function frameRecord(label: string, script: string): number[] {
  return [
    0xff, 0xff, 0xff, 0x3f, 0xff, 0xff,
    ...flashString(label),
    0x04, 0, 0, 0, 0x01, 0, 0, 0, 0x66, 0x1b, 0, 0, 0, 0, 0, 0,
    ...flashString(script),
  ];
}

describe('binary FLA frame scripts', () => {
  it('reads the script after a frame record\'s label', () => {
    const long = `stop();${' '.repeat(300)}`;
    const data = new Uint8Array([1, 2, 3, ...frameRecord('', 'gotoAndPlay(2);'), 9, ...frameRecord('intro', long), ...frameRecord('', '')]);
    const scripts = scanFrameScripts(data);
    expect(scripts.map((s) => s.script)).toEqual(['gotoAndPlay(2);', 'stop();']);
    expect(scripts[0].offset).toBe(3);
  });

  it('reads Flash MX 8-bit labels and scripts, including the long form', () => {
    const ansi = (t: string) => (t.length < 0xff
      ? [t.length, ...[...t].map((c) => c.charCodeAt(0))]
      : [0xff, t.length & 0xff, t.length >> 8, ...[...t].map((c) => c.charCodeAt(0))]);
    const mxRecord = (label: string, script: string) => [
      0xff, 0xff, 0xff, 0x3f, 0xff, 0xff,
      ...ansi(label),
      0x01, 0, 0, 0, 0x01, 0, 0, 0, 0x11, 0x1d, 0, 0, 0, 0, 0, 0,
      ...ansi(script),
    ];
    const long = `#initclip 1\r\n${'x'.repeat(400)}\r\n#endinitclip`;
    const data = new Uint8Array([...mxRecord('up', 'stop();'), 7, ...mxRecord('', long), ...mxRecord('down', '')]);
    expect(scanFrameScripts(data).map((s) => s.script)).toEqual(['stop();', long]);
  });

  it('assigns scripts to the layer whose record follows them', () => {
    const byLayer = scriptsByLayer([{ offset: 10, script: 'a' }, { offset: 50, script: 'b' }, { offset: 60, script: 'c' }], [40, 100]);
    expect([...byLayer]).toEqual([[0, 'a'], [1, 'b\nc']]);
  });

  it('finds the AS2 frame script in btnstrob.fla', async () => {
    const bytes = await loadBtnstrob();
    const ole = new OLE2File(bytes);
    const scripts = scanFrameScripts(ole.readStream('Page 1'));
    expect(scripts).toHaveLength(1);
    expect(scripts[0].script).toMatch(/^fncStrobe = function \(rfcClip\) \{/);
    expect(scripts[0].script).toContain('mvcBtnStrobe.onRollOver = function() {');

    const doc = parseBinaryFLA(bytes);
    const frames = doc.timelines[0].layers.flatMap((layer) => layer.frames.map((frame) => ({ layer: layer.name, frame })));
    const withScript = frames.filter((f) => f.frame.actionScript);
    expect(withScript.map((f) => f.layer)).toEqual(['Layer 1']);
    expect(withScript[0].frame.actionScript).toBe(scripts[0].script);
    // The layer holding the instance has none.
    expect(frames.find((f) => f.layer === 'Layer 2')?.frame.actionScript).toBeUndefined();
  });
});
