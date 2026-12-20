"use strict";
// Current input contract; no emulator, browser downloads or game media needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../site/made-mouse.js"), "utf8");

function fixture({pointer = true, captured = false} = {}) {
  let now = 10000, nextTimer = 0;
  const timers = new Map(), calls = [], captures = new Set();
  class Target {
    constructor() { this.listeners = new Map(); }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
    emit(type, attrs = {}) {
      const event = {type, target: canvas, pointerId: 1, pointerType: "touch", button: 0,
        clientX: 420, clientY: 290, prevented: false, stopped: false,
        preventDefault() { this.prevented = true; },
        stopImmediatePropagation() { this.stopped = true; }, ...attrs};
      for (const fn of [...(this.listeners.get(type) || [])]) {
        fn(event);
        if (event.stopped) break;
      }
      return event;
    }
  }
  const stage = new Target(), root = new Target(), document = new Target();
  const canvas = {tagName: "CANVAS", focus() {},
    getBoundingClientRect: () => ({left: 100, top: 50, width: 640, height: 480, right: 740, bottom: 530})};
  const overlay = {tagName: "DIV", classList: {contains: name => name === "emulator-mouse-overlay"}};
  const control = {tagName: "BUTTON", classList: {contains: () => false}};
  stage.contains = target => [stage, canvas, overlay, control].includes(target);
  stage.querySelector = () => canvas;
  stage.setPointerCapture = id => captures.add(id);
  stage.hasPointerCapture = id => captures.has(id);
  stage.releasePointerCapture = id => {
    captures.delete(id);
    stage.emit("lostpointercapture", {pointerId: id, target: stage});
  };
  root.setTimeout = (fn, delay) => {
    const id = ++nextTimer;
    timers.set(id, {fn, at: now + delay});
    return id;
  };
  root.clearTimeout = id => timers.delete(id);
  if (pointer) root.PointerEvent = function() {};
  class ClockDate extends Date { static now() { return now; } }
  document.pointerLockElement = null;
  const ci = {
    sendMouseMotion: (...args) => calls.push(["motion", ...args]),
    sendMouseButton: (...args) => calls.push(["button", ...args]),
    sendMouseRelativeMotion: (...args) => calls.push(["relative", ...args])
  };
  vm.runInNewContext(source, {window: root, document, Date: ClockDate});
  const input = root.RTZ_MouseInput.attach(stage, ci, captured);
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  }
  return {stage, root, document, canvas, overlay, control, input, calls, timers, captures,
    advance, buttons: () => calls.filter(call => call[0] === "button")};
}

let passed = 0;
function test(name, run) {
  run();
  console.log("PASS " + name);
  passed++;
}

test("short touch clicks left on release, using CSS coordinates", () => {
  const f = fixture();
  assert.equal(f.stage.emit("pointerdown", {target: f.overlay}).prevented, true);
  assert.deepEqual(f.calls, [["motion", .5, .5]]);
  f.advance(100);
  f.stage.emit("pointerup", {target: f.stage});
  assert.deepEqual(f.buttons(), [["button", 0, true]]);
  f.advance(50);
  assert.deepEqual(f.buttons(), [["button", 0, true], ["button", 0, false]]);
  f.advance(2000);
  assert.equal(f.buttons().length, 2);
  assert.equal(f.captures.size, 0);
});

test("hold clicks right once, without any left-click", () => {
  const f = fixture();
  f.stage.emit("pointerdown");
  f.advance(499);
  assert.equal(f.buttons().length, 0);
  f.advance(1);
  assert.deepEqual(f.buttons(), [["button", 1, true]]);
  f.advance(10000);
  f.stage.emit("pointerup", {target: f.stage});
  assert.deepEqual(f.buttons(), [["button", 1, true], ["button", 1, false]]);
  assert.equal(f.timers.size, 0);
});

test("small jitter is allowed; moving away cancels the entire tap/hold", () => {
  const f = fixture();
  f.stage.emit("pointerdown");
  f.stage.emit("pointermove", {target: f.stage, clientX: 429});
  f.advance(500);
  assert.equal(f.buttons()[0][1], 1);
  f.stage.emit("pointerup", {target: f.stage, clientX: 429});
  f.advance(50);
  const g = fixture();
  g.stage.emit("pointerdown");
  g.stage.emit("pointermove", {target: g.stage, clientX: 431});
  g.advance(1000);
  g.stage.emit("pointerup", {target: g.stage, clientX: 431});
  assert.deepEqual(g.buttons(), []);
});

test("leaving the picture or moving on release cannot click", () => {
  for (const clientX of [99, 440]) {
    const f = fixture();
    f.stage.emit("pointerdown");
    f.stage.emit("pointerup", {target: f.stage, clientX});
    f.advance(1000);
    assert.deepEqual(f.buttons(), []);
  }
});

test("two fingers cancel; a subsequent independent tap still works", () => {
  const f = fixture();
  f.stage.emit("pointerdown");
  f.advance(450);
  f.stage.emit("pointerdown", {pointerId: 2});
  f.advance(1000);
  f.stage.emit("pointerup", {target: f.stage});
  f.stage.emit("pointerup", {target: f.stage, pointerId: 2});
  assert.deepEqual(f.buttons(), []);
  f.stage.emit("pointerdown", {pointerId: 3});
  f.stage.emit("pointerup", {target: f.stage, pointerId: 3});
  f.advance(50);
  assert.deepEqual(f.buttons(), [["button", 0, true], ["button", 0, false]]);
});

test("cancellation, lost capture, focus loss and hidden tabs clear holds", () => {
  for (const cancel of [f => f.stage.emit("pointercancel"),
    f => f.stage.emit("lostpointercapture"), f => f.root.emit("blur"),
    f => { f.document.hidden = true; f.document.emit("visibilitychange"); }]) {
    const f = fixture();
    f.stage.emit("pointerdown");
    cancel(f);
    f.advance(1000);
    assert.deepEqual(f.buttons(), []);
  }
});

test("ending a session releases a touch button and removes handlers/timers", () => {
  const f = fixture();
  f.stage.emit("pointerdown");
  f.advance(500);
  f.input.dispose();
  assert.deepEqual(f.buttons(), [["button", 1, true], ["button", 1, false]]);
  assert.equal(f.timers.size, 0);
  assert.equal(f.captures.size, 0);
  for (const target of [f.stage, f.root, f.document])
    assert.equal([...target.listeners.values()].reduce((n, set) => n + set.size, 0), 0);
});

test("touch compatibility clicks/menus are suppressed, not UI controls", () => {
  const f = fixture();
  f.stage.emit("pointerdown");
  f.advance(600);
  f.stage.emit("pointerup");
  for (const type of ["click", "contextmenu"])
    assert.equal(f.stage.emit(type, {pointerType: undefined}).prevented, true);
  assert.equal(f.stage.emit("contextmenu", {target: f.stage, pointerType: undefined}).prevented, true);
  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"])
    assert.equal(f.stage.emit(type, {pointerType: undefined}).prevented, true);
  assert.equal(f.stage.emit("touchstart", {target: f.control, pointerType: undefined}).prevented, false);
  assert.equal(f.stage.emit("pointerdown", {target: f.control}).prevented, false);
});

test("real mouse buttons and absolute movement retain their existing mapping", () => {
  const f = fixture();
  f.stage.emit("pointermove", {pointerType: "mouse"});
  for (const button of [0, 2, 1]) {
    f.stage.emit("pointerdown", {pointerType: "mouse", button});
    f.stage.emit("pointerup", {pointerType: "mouse", button});
  }
  assert.deepEqual(f.buttons(), [0, 1, 2].flatMap(button => [["button", button, true], ["button", button, false]]));
  assert.equal(f.timers.size, 0);
  assert.equal(f.stage.emit("contextmenu", {pointerType: "mouse"}).prevented, false);
});

test("a physical mouse immediately after touch is not treated as touch", () => {
  const f = fixture();
  f.stage.emit("pointerdown");
  f.stage.emit("pointerup");
  f.advance(50);
  f.stage.emit("pointerdown", {pointerType: "mouse", button: 2});
  f.stage.emit("pointerup", {pointerType: "mouse", button: 2});
  assert.equal(f.stage.emit("contextmenu", {pointerType: undefined}).prevented, false);
  assert.equal(f.stage.emit("click", {pointerType: undefined}).prevented, false);
  assert.deepEqual(f.buttons().slice(-2), [["button", 1, true], ["button", 1, false]]);
});

test("mouse capture and pointer lock still bypass the absolute mouse mapper", () => {
  for (const locked of [false, true]) {
    const f = fixture({captured: !locked});
    if (locked) f.document.pointerLockElement = f.canvas;
    const e = f.stage.emit("pointerdown", {pointerType: "mouse"});
    assert.equal(e.prevented, false);
    assert.deepEqual(f.calls, []);
    assert.equal(f.timers.size, 0);
  }
});

test("touch still works with the page's optional mouse-capture toggle enabled", () => {
  const f = fixture({captured: true});
  f.stage.emit("pointerdown");
  f.advance(550);
  f.stage.emit("pointerup");
  assert.deepEqual(f.buttons(), [["button", 1, true], ["button", 1, false]]);
});

test("mouse-only fallback has no hold behavior", () => {
  const f = fixture({pointer: false});
  f.stage.emit("mousedown", {pointerType: undefined});
  f.advance(1000);
  f.stage.emit("mouseup", {pointerType: undefined});
  assert.deepEqual(f.buttons(), [["button", 0, true], ["button", 0, false]]);
  assert.equal(f.timers.size, 0);
  assert.equal(f.stage.emit("touchstart", {pointerType: undefined}).prevented, false);
});

console.log(`PASS: ${passed} mouse/touch input contracts`);
