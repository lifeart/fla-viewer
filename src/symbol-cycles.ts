import type { FLADocument, Symbol, Timeline } from './types';
import { getWithNormalizedPath } from './path-utils';

/**
 * Remove symbol instances that would make a symbol contain itself, directly or
 * through other symbols.
 *
 * Flash never saves such a file (the editor refuses to place a symbol inside
 * itself), so a cycle means the file was misread or is malformed. Left in, it
 * is not just drawn wrong: a symbol that holds several copies of itself makes
 * every recursive walk (rendering, masks, hit areas, export) branch at each
 * level, and the 50-level depth limits still allow billions of calls, which
 * froze the tab on a misread Flash MX file.
 *
 * Walks from the scenes first, so the copy that is dropped is the one that
 * closes the loop as seen from the stage, then from every remaining symbol.
 * Returns a description of each dropped link ("A -> B").
 */
export function breakSymbolCycles(doc: FLADocument): string[] {
  const broken: string[] = [];
  // Keyed by the symbol itself: the library map can hold one symbol under
  // both its original and its slash-normalized name.
  // 1 = on the current path, 2 = finished
  const state = new Map<Symbol, 1 | 2>();

  const visitTimeline = (owner: string | null, timeline: Timeline): void => {
    for (const layer of timeline.layers) {
      for (const frame of layer.frames) {
        const kept = frame.elements.filter((element) => {
          if (element.type !== 'symbol') return true;
          const target = getWithNormalizedPath(doc.symbols, element.libraryItemName);
          if (!target) return true;
          if (owner !== null && state.get(target) === 1) {
            broken.push(`${owner} -> ${element.libraryItemName}`);
            return false;
          }
          visitSymbol(target);
          return true;
        });
        if (kept.length !== frame.elements.length) frame.elements = kept;
      }
    }
  };

  const visitSymbol = (symbol: Symbol): void => {
    if (state.has(symbol)) return;
    state.set(symbol, 1);
    visitTimeline(symbol.name, symbol.timeline);
    state.set(symbol, 2);
  };

  for (const timeline of doc.timelines) visitTimeline(null, timeline);
  for (const symbol of doc.symbols.values()) visitSymbol(symbol);

  if (broken.length > 0) {
    console.warn(
      `FLA: ignored ${broken.length} symbol placement(s) that would make a symbol contain itself: ` +
        broken.slice(0, 10).join(', ') +
        (broken.length > 10 ? ', …' : '')
    );
  }
  return broken;
}
