import { describe, it, expect } from 'vitest';
import { compileFrameScript, compileInstanceScript, detectScriptLanguage } from '../timeline-script';

describe('compileFrameScript: timeline commands', () => {
  it('reads bare AS commands with 1-based frame numbers', () => {
    const { actions, skipped } = compileFrameScript('stop();\ngotoAndPlay(5);\ngotoAndStop("menu")', 'as');
    expect(actions).toEqual([
      { op: 'stop', target: [] },
      { op: 'gotoAndPlay', target: [], args: [{ kind: 'number', frame: 4 }] },
      { op: 'gotoAndStop', target: [], args: [{ kind: 'label', label: 'menu' }] },
    ]);
    expect(skipped).toEqual([]);
  });

  it('reads Canvas JavaScript with 0-based frame numbers', () => {
    const { actions } = compileFrameScript('this.stop();\nthis.gotoAndPlay(5);', 'js');
    expect(actions).toEqual([
      { op: 'stop', target: [] },
      { op: 'gotoAndPlay', target: [], args: [{ kind: 'number', frame: 5 }] },
    ]);
  });

  it('resolves targets: root, parent, casts, instance paths', () => {
    const { actions } = compileFrameScript([
      '_root.gotoAndStop(2);',
      '_parent.play();',
      'MovieClip(this.parent).nextFrame();',
      'MovieClip(root).menu_mc.stop();',
      'this["intro"].play();',
      'exportRoot.gotoAndPlay("go");',
      'getChildByName("a").stop();',
    ].join('\n'), 'as');
    expect(actions.map((a) => a.target)).toEqual([
      [{ kind: 'root' }],
      [{ kind: 'parent' }],
      [{ kind: 'parent' }],
      [{ kind: 'root' }, { kind: 'child', name: 'menu_mc' }],
      [{ kind: 'child', name: 'intro' }],
      [{ kind: 'root' }],
      [{ kind: 'child', name: 'a' }],
    ]);
  });

  it('reads currentFrame arithmetic and scene arguments', () => {
    const { actions } = compileFrameScript('gotoAndStop(currentFrame + 2);\ngotoAndPlay("Scene 2", 1);\ngotoAndPlay(1, "Scene 2");', 'as');
    expect(actions).toEqual([
      { op: 'gotoAndStop', target: [], args: [{ kind: 'relative', delta: 2 }] },
      { op: 'gotoAndPlay', target: [], args: [{ kind: 'label', label: 'Scene 2' }, { kind: 'number', frame: 0 }] },
      { op: 'gotoAndPlay', target: [], args: [{ kind: 'number', frame: 0 }, { kind: 'label', label: 'Scene 2' }] },
    ]);
  });

  it('skips and lists what it does not run, without evaluating it', () => {
    const { actions, skipped } = compileFrameScript([
      'var count:int = 0;',
      'if (count > 2) { gotoAndPlay(1); } else { play(); }',
      'for (var i = 0; i < 3; i++) trace(i);',
      'mc._visible = false;',
      'getURL("http://example.com");',
      'play();',
    ].join('\n'), 'as');
    expect(actions).toEqual([{ op: 'play', target: [] }]);
    expect(skipped).toEqual([
      'var count:int = 0;',
      'if (count > 2) { gotoAndPlay(1); } else { play(); }',
      'for (var i = 0; i < 3; i++) trace(i);',
      'mc._visible = false;',
      'getURL("http://example.com");',
    ]);
  });

  it('keeps a conditional stop() as a stop, as before scripts ran', () => {
    const { actions } = compileFrameScript('if (done) stop();', 'as');
    expect(actions).toEqual([{ op: 'stop', target: [] }]);
  });

  it('sends bare commands in with() and tellTarget() to their target', () => {
    const { actions } = compileFrameScript('with (menu_mc) { stop(); gotoAndStop("open"); }\ntellTarget ("/intro/logo") { play(); }\ntellTarget ("../") { nextFrame(); }\ntellTarget (_root.box) { prevFrame(); }\ntellTarget (root["tip"]) { trace("x"); stop(); }', 'as');
    expect(actions).toEqual([
      { op: 'stop', target: [{ kind: 'child', name: 'menu_mc' }] },
      { op: 'gotoAndStop', target: [{ kind: 'child', name: 'menu_mc' }], args: [{ kind: 'label', label: 'open' }] },
      { op: 'play', target: [{ kind: 'root' }, { kind: 'child', name: 'intro' }, { kind: 'child', name: 'logo' }] },
      { op: 'nextFrame', target: [{ kind: 'parent' }] },
      { op: 'prevFrame', target: [{ kind: 'root' }, { kind: 'child', name: 'box' }] },
      { op: 'stop', target: [{ kind: 'root' }, { kind: 'child', name: 'tip' }] },
    ]);
  });

  it('does not count a stop() inside with() as the timeline\'s own stop', () => {
    expect(compileFrameScript('if (a) { with (mc) stop(); }', 'as').actions).toEqual([]);
    expect(compileFrameScript('if (a) { tellTarget("mc") { stop(); } }', 'as').actions).toEqual([]);
  });

  it('ignores comments, strings and trace', () => {
    const { actions, skipped } = compileFrameScript('// stop();\n/* play(); */\ntrace("gotoAndPlay(3)");\nnextFrame();', 'as');
    expect(actions).toEqual([{ op: 'nextFrame', target: [] }]);
    expect(skipped).toEqual([]);
  });

  it('expands calls to functions the script declares', () => {
    const { actions, skipped } = compileFrameScript('function init():void {\n  menu.stop();\n}\ninit();', 'as');
    expect(actions).toEqual([{ op: 'stop', target: [{ kind: 'child', name: 'menu' }] }]);
    expect(skipped).toEqual([]);
  });
});

describe('compileFrameScript: mouse handlers', () => {
  it('reads AS3 addEventListener with a named handler', () => {
    const { actions, listeners } = compileFrameScript([
      'import flash.events.MouseEvent;',
      'stop();',
      'next_btn.addEventListener(MouseEvent.CLICK, onNext);',
      'function onNext(e:MouseEvent):void {',
      '  gotoAndStop("page2");',
      '}',
    ].join('\n'), 'as');
    expect(actions).toEqual([{ op: 'stop', target: [] }]);
    expect(listeners).toEqual([{
      target: [{ kind: 'child', name: 'next_btn' }],
      event: 'release',
      handler: 'onNext',
      actions: [{ op: 'gotoAndStop', target: [], args: [{ kind: 'label', label: 'page2' }] }],
    }]);
  });

  it('reads Canvas addEventListener with bind(this) and inline functions', () => {
    const { listeners } = compileFrameScript([
      'var _this = this;',
      'this.play_btn.addEventListener("click", fl_Click.bind(this));',
      'function fl_Click() { this.gotoAndPlay(10); }',
      '_this.menu.addEventListener("mouseover", function () { _this.menu.gotoAndStop(1); });',
    ].join('\n'), 'js');
    expect(listeners).toEqual([
      {
        target: [{ kind: 'child', name: 'play_btn' }],
        event: 'release',
        handler: 'fl_Click',
        actions: [{ op: 'gotoAndPlay', target: [], args: [{ kind: 'number', frame: 10 }] }],
      },
      {
        target: [{ kind: 'child', name: 'menu' }],
        event: 'over',
        handler: 'fn#0',
        actions: [{ op: 'gotoAndStop', target: [{ kind: 'child', name: 'menu' }], args: [{ kind: 'number', frame: 1 }] }],
      },
    ]);
  });

  it('reads AS2 handler assignments; this is the button there', () => {
    const { listeners } = compileFrameScript('btn.onRelease = function () {\n  this.gotoAndStop(2);\n  _root.play();\n};', 'as');
    expect(listeners).toEqual([{
      target: [{ kind: 'child', name: 'btn' }],
      event: 'release',
      handler: 'fn#0',
      assign: true,
      actions: [
        { op: 'gotoAndStop', target: [{ kind: 'child', name: 'btn' }], args: [{ kind: 'number', frame: 1 }] },
        { op: 'play', target: [{ kind: 'root' }] },
      ],
    }]);
  });

  it('does not run handler bodies at frame entry', () => {
    const { actions } = compileFrameScript('b.addEventListener(MouseEvent.CLICK, function(e) { stop(); });', 'as');
    expect(actions).toEqual([]);
  });

  it('reads removeEventListener', () => {
    const { listeners } = compileFrameScript('b.removeEventListener(MouseEvent.CLICK, go);\nfunction go(e) { play(); }', 'as');
    expect(listeners[0]).toMatchObject({ remove: true, handler: 'go', event: 'release' });
  });
});

describe('compileInstanceScript: AS2 on()', () => {
  it('reads on() blocks with several events', () => {
    const { listeners } = compileInstanceScript('on (release, releaseOutside) {\n  gotoAndPlay(3);\n}\non (rollOver) { _root.mc.play(); }');
    expect(listeners.map((l) => l.event)).toEqual(['release', 'releaseOutside', 'over']);
    expect(listeners[0].actions).toEqual([{ op: 'gotoAndPlay', target: [], args: [{ kind: 'number', frame: 2 }] }]);
    expect(listeners[2].actions).toEqual([{ op: 'play', target: [{ kind: 'root' }, { kind: 'child', name: 'mc' }] }]);
  });

  it('skips onClipEvent and keyPress', () => {
    const { listeners, skipped } = compileInstanceScript('onClipEvent (enterFrame) { _x += 1; }\non (keyPress "<Space>") { play(); }');
    expect(listeners).toEqual([]);
    expect(skipped).toHaveLength(2);
  });
});

describe('detectScriptLanguage', () => {
  it('tells Canvas JavaScript from ActionScript', () => {
    expect(detectScriptLanguage(['this.stop();', 'this.btn.addEventListener("click", f.bind(this));'])).toBe('js');
    expect(detectScriptLanguage(['stop();'])).toBe('as');
    expect(detectScriptLanguage(['this.stop();', 'btn.addEventListener(MouseEvent.CLICK, f);'])).toBe('as');
  });
});

describe('btnstrob.fla frame script (real AS2)', () => {
  it('registers its rollOver/rollOut handlers and skips the strobe code', async () => {
    const { default: url } = await import('./fixtures/btnstrob.fla?url');
    const { parseBinaryFLA } = await import('../binary-fla-parser');
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const doc = parseBinaryFLA(bytes);
    const script = doc.timelines[0].layers.flatMap((l) => l.frames).find((f) => f.actionScript)!.actionScript!;
    const compiled = compileFrameScript(script, detectScriptLanguage([script]));
    expect(compiled.actions).toEqual([]);
    expect(compiled.listeners.map((l) => [l.target, l.event])).toEqual([
      [[{ kind: 'child', name: 'mvcBtnStrobe' }], 'over'],
      [[{ kind: 'child', name: 'mvcBtnStrobe' }], 'out'],
    ]);
    // Their bodies are conditions and property writes: nothing runs.
    expect(compiled.listeners.every((l) => l.actions.length === 0)).toBe(true);
    expect(compiled.skipped).toContain('nbrStrobeInterval = 50;');
  });
});
