/**
 * A small, safe subset of frame scripts: timeline commands and simple mouse
 * handlers, read from ActionScript 1/2/3 and from Animate's HTML5 Canvas
 * JavaScript.
 *
 * Scripts in a file are untrusted, so they are never evaluated. This module
 * tokenizes a script and recognizes a fixed list of statement shapes:
 *
 * - timeline commands on a timeline: `stop()`, `play()`, `gotoAndPlay(f)`,
 *   `gotoAndStop(f)`, `nextFrame()`, `prevFrame()`, `nextScene()`,
 *   `prevScene()`, where `f` is a frame number, a label, `currentFrame ± n`,
 *   optionally with a scene; called bare or on a target such as `this`,
 *   `_root`, `_parent`, `root`, `parent`, `exportRoot`, `MovieClip(root)`, an
 *   instance name (`menu.gotoAndStop(2)`) or a path of them;
 * - mouse handlers: AS2 `on (release) { … }` on an instance, AS2
 *   `btn.onRelease = function () { … }`, AS3 `btn.addEventListener(
 *   MouseEvent.CLICK, handler)` and Canvas `this.btn.addEventListener("click",
 *   handler.bind(this))`, where the handler's body is made of the commands
 *   above;
 * - calls to functions the script declares, expanded in place.
 *
 * Everything else (conditions, loops, assignments, other calls) is skipped and
 * listed in `skipped`, so the viewer can say what did not run.
 */
import { callsStop } from './symbol-loop';

export type ScriptLanguage = 'as' | 'js';

/** One step of a path from the timeline the script runs in. */
export type PathStep = { kind: 'root' } | { kind: 'parent' } | { kind: 'child'; name: string };

/** A frame reference, with frame numbers already 0-based. */
export type FrameRef =
  | { kind: 'number'; frame: number }
  | { kind: 'label'; label: string }
  | { kind: 'relative'; delta: number };

export type ScriptAction =
  | { op: 'stop' | 'play' | 'nextFrame' | 'prevFrame' | 'nextScene' | 'prevScene'; target: PathStep[] }
  | {
      op: 'gotoAndPlay' | 'gotoAndStop';
      target: PathStep[];
      /** The arguments as written: a frame, or a scene and a frame (AS2), or a frame and a scene (AS3). */
      args: FrameRef[];
    };

export type MouseEventKind = 'press' | 'release' | 'releaseOutside' | 'over' | 'out';

export interface ScriptListener {
  /** The instance the handler is attached to, from the timeline the script runs in. */
  target: PathStep[];
  event: MouseEventKind;
  actions: ScriptAction[];
  /** A stable name for the handler, so that registering it twice adds it once. */
  handler: string;
  /** `removeEventListener`: takes the handler off again. */
  remove?: boolean;
  /** AS2 `btn.onRelease = …`: replaces the target's earlier handler for the event. */
  assign?: boolean;
}

export interface CompiledScript {
  /** Commands that run when the frame is entered. */
  actions: ScriptAction[];
  /** Mouse handlers the frame registers (frame scripts) or the instance carries (`on()`). */
  listeners: ScriptListener[];
  /** Statements that were not run, as written (trimmed, shortened). */
  skipped: string[];
}

// ── Tokens ────────────────────────────────────────────────────────────────

type TokenType = 'ident' | 'number' | 'string' | 'punct' | 'regex';
interface Token {
  type: TokenType;
  value: string;
  /** A line break comes before this token. */
  nl: boolean;
  start: number;
  end: number;
}

const OPERATOR_CHARS = '=!<>&|+-*/%^~?:';
const REGEX_PREV = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '>', '<', '~', '^']);

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let nl = false;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n' || ch === '\r') { nl = true; i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      if (src.slice(i, stop).includes('\n')) nl = true;
      i = stop;
      continue;
    }
    const start = i;
    const prev = tokens[tokens.length - 1];
    if (ch === '"' || ch === "'" || ch === '`') {
      let value = '';
      i++;
      while (i < src.length && src[i] !== ch) {
        if (src[i] === '\\' && i + 1 < src.length) {
          const esc = src[i + 1];
          value += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
          i += 2;
          continue;
        }
        value += src[i++];
      }
      i++;
      tokens.push({ type: 'string', value, nl, start, end: i });
    } else if (ch === '/' && (!prev || (prev.type === 'punct' && REGEX_PREV.has(prev.value[prev.value.length - 1])) ||
        (prev.type === 'ident' && (prev.value === 'return' || prev.value === 'typeof')))) {
      // Regex literal: skip to its closing slash.
      let inClass = false;
      i++;
      while (i < src.length && src[i] !== '\n') {
        const c = src[i];
        if (c === '\\') { i += 2; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) break;
        i++;
      }
      i++;
      while (i < src.length && /[a-z]/i.test(src[i])) i++;
      tokens.push({ type: 'regex', value: src.slice(start, i), nl, start, end: i });
    } else if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      while (i < src.length && /[0-9a-fA-FxX.]/.test(src[i])) i++;
      tokens.push({ type: 'number', value: src.slice(start, i), nl, start, end: i });
    } else if (/[A-Za-z_$\u00c0-\uffff]/.test(ch)) {
      while (i < src.length && /[\w$\u00c0-\uffff]/.test(src[i])) i++;
      tokens.push({ type: 'ident', value: src.slice(start, i), nl, start, end: i });
    } else if (OPERATOR_CHARS.includes(ch)) {
      while (i < src.length && OPERATOR_CHARS.includes(src[i]) && !(src[i] === '/' && (src[i + 1] === '/' || src[i + 1] === '*'))) i++;
      tokens.push({ type: 'punct', value: src.slice(start, i), nl, start, end: i });
    } else {
      i++;
      tokens.push({ type: 'punct', value: ch, nl, start, end: i });
    }
    nl = false;
  }
  return tokens;
}

// ── Parsing ───────────────────────────────────────────────────────────────

const TIMELINE_METHODS = new Set([
  'stop', 'play', 'gotoAndPlay', 'gotoAndStop', 'nextFrame', 'prevFrame', 'nextScene', 'prevScene',
]);
const ROOT_NAMES = new Set(['_root', 'root', 'exportRoot', '_level0']);
const PARENT_NAMES = new Set(['_parent', 'parent']);
// Control flow: the whole statement is skipped.
const CONTROL_KEYWORDS = new Set(['if', 'for', 'while', 'do', 'switch', 'try', 'with', 'tellTarget']);
// Statements that do nothing the viewer could show; skipped without a note.
const SILENT_CALLS = new Set(['trace', 'fscommand']);

const AS2_HANDLER_PROPS: Record<string, MouseEventKind> = {
  onPress: 'press',
  onRelease: 'release',
  onReleaseOutside: 'releaseOutside',
  onRollOver: 'over',
  onRollOut: 'out',
  onDragOver: 'over',
  onDragOut: 'out',
};
const AS2_ON_EVENTS: Record<string, MouseEventKind> = {
  press: 'press',
  release: 'release',
  releaseOutside: 'releaseOutside',
  rollOver: 'over',
  rollOut: 'out',
  dragOver: 'over',
  dragOut: 'out',
};
// AS3 MouseEvent constants and their string values, CreateJS event names.
const LISTENER_EVENTS: Record<string, MouseEventKind> = {
  CLICK: 'release',
  MOUSE_DOWN: 'press',
  MOUSE_UP: 'release',
  ROLL_OVER: 'over',
  MOUSE_OVER: 'over',
  ROLL_OUT: 'out',
  MOUSE_OUT: 'out',
  TOUCH_TAP: 'release',
  click: 'release',
  mouseDown: 'press',
  mousedown: 'press',
  mouseUp: 'release',
  pressup: 'release',
  rollOver: 'over',
  rollover: 'over',
  mouseOver: 'over',
  mouseover: 'over',
  rollOut: 'out',
  rollout: 'out',
  mouseOut: 'out',
  mouseout: 'out',
  touchTap: 'release',
};

/** A program item before function calls are expanded. */
type Item =
  | { kind: 'action'; action: ScriptAction }
  | { kind: 'call'; name: string }
  | { kind: 'listener'; target: PathStep[]; event: MouseEventKind; handler: HandlerRef; remove: boolean; assign?: boolean };

type HandlerRef = { kind: 'named'; name: string } | { kind: 'inline'; id: string; items: Item[] };

interface ParseContext {
  lang: ScriptLanguage;
  /** What `this` means inside the body being parsed (AS2 `btn.onRelease = function` bodies: the button). */
  thisPath: PathStep[];
  /** Where bare names resolve first: `with (mc) { stop(); }` and `tellTarget ("mc")` bodies. */
  scopePath?: PathStep[];
}

class Parser {
  private pos = 0;
  readonly functions = new Map<string, Item[]>();
  readonly skipped: string[] = [];
  private inlineCount = 0;

  constructor(private readonly src: string, private readonly tokens: Token[], private readonly lang: ScriptLanguage) {}

  parseProgram(): Item[] {
    return this.parseStatements({ lang: this.lang, thisPath: [] }, false);
  }

  /** AS2 instance script: `on (release, rollOver) { … }` blocks. */
  parseInstanceScript(): Item[] {
    const items: Item[] = [];
    const ctx: ParseContext = { lang: this.lang, thisPath: [] };
    while (!this.atEnd()) {
      const start = this.pos;
      if (this.isIdent('on') && this.peek(1)?.value === '(') {
        this.pos++;
        const events = this.parenRange();
        const kinds: MouseEventKind[] = [];
        let other = false;
        for (let i = events.start; i < events.end; i++) {
          const t = this.tokens[i];
          if (t.type !== 'ident') continue;
          const kind = AS2_ON_EVENTS[t.value];
          if (kind) kinds.push(kind);
          else other = true; // keyPress and friends
        }
        if (!this.isPunct('{')) { this.skipStatement(start); continue; }
        const body = this.parseBlock(ctx);
        if (other && kinds.length === 0) this.note(start, this.pos);
        const id = `on#${this.inlineCount++}`;
        for (const event of kinds) {
          items.push({ kind: 'listener', target: [], event, handler: { kind: 'inline', id, items: body }, remove: false });
        }
        continue;
      }
      this.skipStatement(start);
    }
    return items;
  }

  // ── helpers ──
  private atEnd(): boolean { return this.pos >= this.tokens.length; }
  private peek(offset = 0): Token | undefined { return this.tokens[this.pos + offset]; }
  private isPunct(value: string, offset = 0): boolean {
    const t = this.peek(offset);
    return !!t && t.type === 'punct' && t.value === value;
  }
  private isIdent(value?: string, offset = 0): boolean {
    const t = this.peek(offset);
    return !!t && t.type === 'ident' && (value === undefined || t.value === value);
  }
  private note(startToken: number, endToken: number): void {
    const first = this.tokens[startToken];
    const last = this.tokens[Math.max(startToken, endToken - 1)];
    if (!first || !last) return;
    let text = this.src.slice(first.start, last.end).replace(/\s+/g, ' ').trim();
    if (text.length > 80) text = `${text.slice(0, 77)}...`;
    if (text && text !== ';') this.skipped.push(text);
  }

  /** The token range inside the parentheses at `pos` (which is left after the `)`). */
  private parenRange(): { start: number; end: number } {
    const open = this.pos;
    this.skipBalanced();
    return { start: open + 1, end: this.pos - 1 };
  }

  /** Skip one balanced group starting at an opener, or one token. */
  private skipBalanced(): void {
    const t = this.peek();
    if (!t) return;
    if (t.type === 'punct' && '([{'.includes(t.value)) {
      let depth = 0;
      while (!this.atEnd()) {
        const v = this.peek()!;
        if (v.type === 'punct' && '([{'.includes(v.value)) depth++;
        else if (v.type === 'punct' && ')]}'.includes(v.value)) depth--;
        this.pos++;
        if (depth === 0) return;
      }
      return;
    }
    this.pos++;
  }

  /** Can a statement end between the previous token and the current one (automatic semicolon)? */
  private statementEndsHere(): boolean {
    const t = this.peek();
    if (!t) return true;
    if (t.type === 'punct' && (t.value === ';' || t.value === '}')) return true;
    if (!t.nl) return false;
    const prev = this.tokens[this.pos - 1];
    const continues = t.type === 'punct' && (t.value === '.' || t.value === '(' || t.value === '[' ||
      (OPERATOR_CHARS.includes(t.value[0]) && t.value !== '++' && t.value !== '--' && t.value !== '!'));
    const prevOpen = prev && prev.type === 'punct' && (OPERATOR_CHARS.includes(prev.value[prev.value.length - 1]) || prev.value === ',' || prev.value === '(');
    return !continues && !prevOpen;
  }

  private endStatement(): boolean {
    if (this.isPunct(';')) { this.pos++; return true; }
    return this.statementEndsHere();
  }

  /** Skip the rest of a statement that began at `start`, and note it. */
  private skipStatement(start: number, silent = false): void {
    if (this.pos === start && this.isPunct('}')) { this.pos++; return; }
    if (this.isIdent() && CONTROL_KEYWORDS.has(this.peek()!.value)) {
      this.skipControl();
    } else {
      let first = true;
      while (!this.atEnd()) {
        if (this.isPunct(';')) { this.pos++; break; }
        if (this.isPunct('}')) break;
        if (!first && this.statementEndsHere()) break;
        const wasBrace = this.isPunct('{');
        this.skipBalanced();
        first = false;
        // `function () { … }` as the whole statement value ends with its brace.
        if (wasBrace && this.peek()?.nl) break;
      }
    }
    if (!silent) this.note(start, this.pos);
  }

  /** Skip `if (…) stmt [else stmt]`, loops, `switch`, `try … catch … finally`. */
  private skipControl(): void {
    const keyword = this.peek()!.value;
    this.pos++;
    if (keyword === 'do') {
      this.skipSubStatement();
      if (this.isIdent('while')) { this.pos++; if (this.isPunct('(')) this.skipBalanced(); }
      if (this.isPunct(';')) this.pos++;
      return;
    }
    if (keyword === 'try') {
      this.skipSubStatement();
      while (this.isIdent('catch') || this.isIdent('finally')) {
        this.pos++;
        if (this.isPunct('(')) this.skipBalanced();
        this.skipSubStatement();
      }
      return;
    }
    if (keyword === 'for' && this.isIdent('each')) this.pos++;
    if (this.isPunct('(')) this.skipBalanced();
    this.skipSubStatement();
    if (keyword === 'if' && this.isIdent('else')) {
      this.pos++;
      if (this.isIdent() && CONTROL_KEYWORDS.has(this.peek()!.value)) this.skipControl();
      else this.skipSubStatement();
    }
  }

  private skipSubStatement(): void {
    if (this.isPunct('{')) { this.skipBalanced(); return; }
    if (this.isIdent() && CONTROL_KEYWORDS.has(this.peek()!.value)) { this.skipControl(); return; }
    while (!this.atEnd() && !this.isPunct(';') && !this.isPunct('}')) {
      const before = this.pos;
      this.skipBalanced();
      if (this.pos > before && this.statementEndsHere()) break;
    }
    if (this.isPunct(';')) this.pos++;
  }

  private parseBlock(ctx: ParseContext): Item[] {
    this.pos++; // {
    const items = this.parseStatements(ctx, true);
    if (this.isPunct('}')) this.pos++;
    return items;
  }

  private parseStatements(ctx: ParseContext, inBlock: boolean): Item[] {
    const items: Item[] = [];
    while (!this.atEnd()) {
      if (this.isPunct('}')) {
        if (inBlock) return items;
        this.pos++;
        continue;
      }
      const start = this.pos;
      const parsed = this.parseStatement(ctx);
      if (parsed) items.push(...parsed);
      else {
        this.pos = start;
        this.skipStatement(start);
      }
      if (this.pos === start) this.pos++; // always make progress
    }
    return items;
  }

  /** One statement, or null to skip it. */
  private parseStatement(ctx: ParseContext): Item[] | null {
    const t = this.peek()!;
    if (t.type === 'punct' && t.value === ';') { this.pos++; return []; }
    if (t.type === 'punct' && t.value === '{') return this.parseBlock(ctx);
    if (t.type === 'punct' && t.value === '#') {
      // AS2 #include / #initclip: skip the line.
      const start = this.pos;
      this.pos++;
      while (!this.atEnd() && !this.peek()!.nl) this.pos++;
      this.note(start, this.pos);
      return [];
    }
    if (t.type !== 'ident') return null;

    if (t.value === 'import' || t.value === 'package' || t.value === 'use') {
      const start = this.pos;
      this.pos++;
      while (!this.atEnd() && !this.isPunct(';') && !this.statementEndsHere()) this.pos++;
      if (this.isPunct(';')) this.pos++;
      if (t.value === 'package') this.note(start, this.pos);
      return [];
    }
    if (t.value === 'function' && this.isIdent(undefined, 1)) {
      const name = this.peek(1)!.value;
      this.pos += 2;
      const body = this.parseFunctionRest(ctx);
      if (!body) return null;
      this.functions.set(name, body);
      return [];
    }
    if (t.value === 'var' || t.value === 'let' || t.value === 'const') return this.parseVar(ctx);
    if ((t.value === 'with' || t.value === 'tellTarget') && this.isPunct('(', 1)) return this.parseRetarget(ctx);
    if (CONTROL_KEYWORDS.has(t.value)) return null;

    const start = this.pos;
    const path = this.parsePath(ctx);
    if (!path) return null;

    if (this.isPunct('(')) {
      const args = this.parseArgs();
      if (!this.endStatement()) return null;
      return this.callStatement(path.steps, path.last, args, ctx, start);
    }
    if (this.isPunct('=') && path.last) {
      const kind = AS2_HANDLER_PROPS[path.last];
      if (!kind) return null;
      this.pos++;
      const handler = this.parseHandlerValue({ lang: ctx.lang, thisPath: path.steps });
      if (!handler) return null;
      this.endStatement();
      return [{ kind: 'listener', target: path.steps, event: kind, handler, remove: false, assign: true }];
    }
    return null;
  }

  /** `with (path) { … }`, `tellTarget (path) { … }` or AS1 `tellTarget ("slash/path") { … }`: bare commands go to the target. */
  private parseRetarget(ctx: ParseContext): Item[] | null {
    const keyword = this.peek()!.value;
    this.pos += 2; // keyword (
    let target: PathStep[] | null = null;
    if (keyword === 'tellTarget' && this.peek()?.type === 'string' && this.isPunct(')', 1)) {
      target = slashPath(this.peek()!.value);
      this.pos++;
    } else {
      const path = this.parsePath(ctx);
      if (path) target = path.last === undefined ? path.steps : [...path.steps, ...childStep(path.last)];
    }
    if (!target || !this.isPunct(')')) return null;
    this.pos++;
    if (!this.isPunct('{')) return null;
    const scope = [...(ctx.scopePath ?? []), ...target];
    return this.parseBlock({ ...ctx, scopePath: target[0]?.kind === 'root' ? target : scope });
  }

  private parseVar(ctx: ParseContext): Item[] | null {
    this.pos++;
    if (!this.isIdent()) return null;
    const name = this.peek()!.value;
    this.pos++;
    if (this.isPunct(':')) { this.pos++; this.skipType(); }
    if (!this.isPunct('=')) return this.endStatement() ? [] : null;
    this.pos++;
    // `var _this = this;` (Canvas) is how later code reaches the timeline.
    if (this.isIdent('this') && (this.peek(1)?.value === ';' || this.peek(1)?.nl || !this.peek(1))) {
      this.pos++;
      this.endStatement();
      return [];
    }
    if (this.isIdent('function')) {
      this.pos++;
      if (this.isIdent()) this.pos++;
      const body = this.parseFunctionRest(ctx);
      if (!body) return null;
      this.functions.set(name, body);
      this.endStatement();
      return [];
    }
    return null;
  }

  private skipType(): void {
    if (this.isPunct('*')) { this.pos++; return; }
    while (this.isIdent() || this.isPunct('.') || this.isPunct('<') || this.isPunct('>')) this.pos++;
  }

  /** After `function [name]`: parameters, optional return type, body. */
  private parseFunctionRest(ctx: ParseContext): Item[] | null {
    if (!this.isPunct('(')) return null;
    this.skipBalanced();
    if (this.isPunct(':')) { this.pos++; this.skipType(); }
    if (!this.isPunct('{')) return null;
    return this.parseBlock(ctx);
  }

  /** A handler value: `name`, `name.bind(this)`, `this.name`, or `function (…) { … }`. */
  private parseHandlerValue(ctx: ParseContext): HandlerRef | null {
    if (this.isIdent('function')) {
      this.pos++;
      if (this.isIdent()) this.pos++;
      const items = this.parseFunctionRest(ctx);
      if (!items) return null;
      return { kind: 'inline', id: `fn#${this.inlineCount++}`, items };
    }
    if (this.isIdent('this') && this.isPunct('.', 1) && this.isIdent(undefined, 2)) this.pos += 2;
    if (!this.isIdent()) return null;
    const name = this.peek()!.value;
    this.pos++;
    if (this.isPunct('.') && this.isIdent('bind', 1) && this.isPunct('(', 2)) {
      this.pos += 2;
      this.skipBalanced();
    }
    return { kind: 'named', name };
  }

  /**
   * A target path: `this`, `_root`, `MovieClip(parent)`, `a.b`, `this["a"]`,
   * `getChildByName("a")`, ending before a call or assignment. `last` is the
   * final name (the method or property), `steps` the path before it.
   */
  private parsePath(ctx: ParseContext): { steps: PathStep[]; last?: string } | null {
    const steps: PathStep[] = [];
    let last: string | undefined;
    const push = (name: string | undefined) => {
      if (name === undefined) return;
      if (ROOT_NAMES.has(name)) { steps.length = 0; steps.push({ kind: 'root' }); }
      else if (PARENT_NAMES.has(name)) steps.push({ kind: 'parent' });
      else steps.push({ kind: 'child', name });
    };
    const first = this.peek();
    if (!first || first.type !== 'ident') return null;
    if ((first.value === 'MovieClip' || first.value === 'Object') && this.isPunct('(', 1)) {
      this.pos += 2;
      const inner = this.parsePath(ctx);
      if (!inner || !this.isPunct(')')) return null;
      this.pos++;
      steps.push(...inner.steps);
      push(inner.last);
    } else if (first.value === 'getChildByName' && this.isPunct('(', 1) && this.peek(2)?.type === 'string' && this.isPunct(')', 3)) {
      last = this.peek(2)!.value;
      this.pos += 4;
    } else if (first.value === 'this' || first.value === '_this') {
      this.pos++;
      steps.push(...ctx.thisPath);
    } else {
      this.pos++;
      last = first.value;
      steps.push(...(ctx.scopePath ?? []));
    }
    for (;;) {
      if (this.isPunct('.') && this.isIdent(undefined, 1)) {
        const name = this.peek(1)!.value;
        if (name === 'getChildByName' && this.isPunct('(', 2) && this.peek(3)?.type === 'string' && this.isPunct(')', 4)) {
          push(last);
          last = this.peek(3)!.value;
          this.pos += 5;
          continue;
        }
        push(last);
        last = name;
        this.pos += 2;
        continue;
      }
      if (this.isPunct('[') && this.peek(1)?.type === 'string' && this.isPunct(']', 2)) {
        push(last);
        last = this.peek(1)!.value;
        this.pos += 3;
        continue;
      }
      break;
    }
    return { steps, last };
  }

  /** The argument token ranges of a call at `(`. */
  private parseArgs(): { start: number; end: number }[] {
    const range = this.parenRange();
    const args: { start: number; end: number }[] = [];
    let depth = 0;
    let argStart = range.start;
    for (let i = range.start; i < range.end; i++) {
      const t = this.tokens[i];
      if (t.type === 'punct' && '([{'.includes(t.value)) depth++;
      else if (t.type === 'punct' && ')]}'.includes(t.value)) depth--;
      else if (depth === 0 && t.type === 'punct' && t.value === ',') {
        args.push({ start: argStart, end: i });
        argStart = i + 1;
      }
    }
    if (range.end > argStart) args.push({ start: argStart, end: range.end });
    return args;
  }

  private callStatement(
    steps: PathStep[],
    method: string | undefined,
    args: { start: number; end: number }[],
    ctx: ParseContext,
    start: number
  ): Item[] | null {
    if (!method) return null;
    if (TIMELINE_METHODS.has(method)) {
      const action = this.timelineAction(method, steps, args, ctx);
      return action ? [{ kind: 'action', action }] : null;
    }
    if (method === 'addEventListener' || method === 'removeEventListener') {
      if (args.length < 2) return null;
      const event = this.eventKind(args[0]);
      if (!event) return null;
      const saved = this.pos;
      this.pos = args[1].start;
      const handler = this.parseHandlerValue(ctx);
      const end = this.pos;
      this.pos = saved;
      if (!handler || end !== args[1].end) return null;
      return [{ kind: 'listener', target: steps, event, handler, remove: method === 'removeEventListener' }];
    }
    if (steps.length === 0 && SILENT_CALLS.has(method)) return [];
    if (steps.length === 0 && args.length === 0) {
      // A call to a function the script may declare (resolved once all are read).
      this.note(start, this.pos); // provisional: dropped if the function is found
      return [{ kind: 'call', name: method }];
    }
    return null;
  }

  private eventKind(range: { start: number; end: number }): MouseEventKind | undefined {
    const tokens = this.tokens.slice(range.start, range.end);
    if (tokens.length === 1 && tokens[0].type === 'string') return LISTENER_EVENTS[tokens[0].value];
    const lastToken = tokens[tokens.length - 1];
    if (tokens.length === 3 && tokens[1].value === '.' && lastToken.type === 'ident' &&
        (tokens[0].value === 'MouseEvent' || tokens[0].value === 'TouchEvent')) {
      return LISTENER_EVENTS[lastToken.value];
    }
    return undefined;
  }

  private timelineAction(
    method: string,
    target: PathStep[],
    args: { start: number; end: number }[],
    ctx: ParseContext
  ): ScriptAction | null {
    if (method === 'gotoAndPlay' || method === 'gotoAndStop') {
      if (args.length < 1 || args.length > 2) return null;
      const refs: FrameRef[] = [];
      for (const range of args) {
        const ref = this.frameRef(range, ctx.lang);
        if (!ref) return null;
        refs.push(ref);
      }
      return { op: method, target, args: refs };
    }
    if (args.length !== 0) return null;
    return { op: method as 'stop', target };
  }

  private frameRef(range: { start: number; end: number }, lang: ScriptLanguage): FrameRef | null {
    const tokens = this.tokens.slice(range.start, range.end);
    const base = lang === 'as' ? 1 : 0;
    if (tokens.length === 1 && tokens[0].type === 'string') return { kind: 'label', label: tokens[0].value };
    if (tokens.length === 1 && tokens[0].type === 'number') {
      const n = Number(tokens[0].value);
      return Number.isInteger(n) ? { kind: 'number', frame: n - base } : null;
    }
    // currentFrame ± n, this.currentFrame ± n, _currentframe ± n
    let i = 0;
    if (tokens[0]?.value === 'this' && tokens[1]?.value === '.') i = 2;
    const name = tokens[i]?.value;
    if (name !== 'currentFrame' && name !== '_currentframe') return null;
    if (tokens.length === i + 1) return { kind: 'relative', delta: 0 };
    const op = tokens[i + 1];
    const num = tokens[i + 2];
    if (tokens.length !== i + 3 || !num || num.type !== 'number' || (op.value !== '+' && op.value !== '-')) return null;
    const n = Number(num.value);
    if (!Number.isInteger(n)) return null;
    return { kind: 'relative', delta: op.value === '+' ? n : -n };
  }
}

function childStep(name: string): PathStep[] {
  if (ROOT_NAMES.has(name)) return [{ kind: 'root' }];
  if (PARENT_NAMES.has(name)) return [{ kind: 'parent' }];
  return [{ kind: 'child', name }];
}

/** An AS1 target path: `/` is the root, `..` the parent, `a/b` or `a.b` children, `_root.a` too. */
function slashPath(text: string): PathStep[] | null {
  const steps: PathStep[] = [];
  let rest = text.trim();
  if (rest.startsWith('/')) { steps.push({ kind: 'root' }); rest = rest.slice(1); }
  for (const segment of rest.split('/')) {
    if (segment === '..') { steps.push({ kind: 'parent' }); continue; }
    for (const part of segment.split(/[.:]/)) {
      if (part === '') continue;
      if (!/^[A-Za-z_$][\w$]*$/.test(part)) return null;
      steps.push(...childStep(part));
    }
  }
  return steps;
}

// ── Expansion ─────────────────────────────────────────────────────────────

const MAX_CALL_DEPTH = 8;

function expand(
  items: Item[],
  functions: Map<string, Item[]>,
  out: { actions: ScriptAction[]; listeners: ScriptListener[] },
  depth: number,
  stack: string[]
): void {
  for (const item of items) {
    if (item.kind === 'action') out.actions.push(item.action);
    else if (item.kind === 'call') {
      const body = functions.get(item.name);
      if (!body || depth >= MAX_CALL_DEPTH || stack.includes(item.name)) continue;
      expand(body, functions, out, depth + 1, [...stack, item.name]);
    } else {
      const body = item.handler.kind === 'named' ? functions.get(item.handler.name) : item.handler.items;
      if (!body) continue;
      const inner = { actions: [] as ScriptAction[], listeners: [] as ScriptListener[] };
      expand(body, functions, inner, depth + 1, stack);
      const handler = item.handler.kind === 'named' ? item.handler.name : item.handler.id;
      out.listeners.push({
        target: item.target,
        event: item.event,
        actions: inner.actions,
        handler,
        ...(item.remove && { remove: true }),
        ...(item.assign && { assign: true }),
      });
    }
  }
}

function finish(parser: Parser, items: Item[]): CompiledScript {
  const out = { actions: [] as ScriptAction[], listeners: [] as ScriptListener[] };
  expand(items, parser.functions, out, 0, []);
  // Calls to declared functions were noted provisionally; keep only the rest.
  const declared = [...parser.functions.keys()].map((name) => new RegExp(`^${name.replace(/\$/g, '\\$')}\\s*\\(\\s*\\)\\s*;?$`));
  const skipped = parser.skipped.filter((text) => !declared.some((re) => re.test(text)));
  return { actions: out.actions, listeners: out.listeners, skipped };
}

const isSelf = (path: PathStep[]) => path.length === 0;

/** Compile a frame script. */
export function compileFrameScript(src: string, lang: ScriptLanguage): CompiledScript {
  const parser = new Parser(src, tokenize(src), lang);
  const compiled = finish(parser, parser.parseProgram());
  // A conditional `if (…) stop();` is not run, but a clip that stops itself
  // there would otherwise cycle through its states: keep the stop, as the
  // viewer did before it ran scripts.
  if (!compiled.actions.some((a) => a.op === 'stop' && isSelf(a.target)) && callsStop(src)) {
    compiled.actions.push({ op: 'stop', target: [] });
  }
  return compiled;
}

/** Compile an AS2 instance script (`on (…) { … }` handlers). */
export function compileInstanceScript(src: string): CompiledScript {
  const parser = new Parser(src, tokenize(src), 'as');
  return finish(parser, parser.parseInstanceScript());
}

/**
 * Whether a document's scripts are Animate HTML5 Canvas JavaScript (0-based
 * frame numbers, `this.` everywhere) rather than ActionScript (1-based).
 * Inferred from the scripts: Canvas code uses `exportRoot`, `createjs`,
 * `.bind(this)`, `var _this = this` or string event names.
 */
export function detectScriptLanguage(scripts: Iterable<string>): ScriptLanguage {
  const jsMarker = /\bexportRoot\b|\bcreatejs\b|\.bind\s*\(\s*this\s*\)|\bvar\s+_this\s*=\s*this\b|addEventListener\s*\(\s*["'](?:click|mousedown|pressup|rollover|rollout|mouseover|mouseout|tick)["']/;
  const asMarker = /\bMouseEvent\.|\bimport\s+flash\.|\bon\s*\(\s*(?:press|release|rollOver)|\b_root\b|\b_parent\b|:\s*(?:void|MouseEvent|Event|int|Number|String)\b/;
  let js = false;
  for (const script of scripts) {
    if (asMarker.test(script)) return 'as';
    if (jsMarker.test(script)) js = true;
  }
  return js ? 'js' : 'as';
}
