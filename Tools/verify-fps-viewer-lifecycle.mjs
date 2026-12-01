import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Run the shipped viewer and overlay with a canvas and USB-event bridge double.
// No VNC connection or physical touch is sent by this check.
let videoReady = false, nativeViewport = null;
const events = [], connections = [], observers = [];
const pointerEvents = [], animationFrames = new Map();
let nextFrame = 0;
const canvasRect = { left: 120, top: 40, width: 640, height: 480 };
const eventTarget = () => ({
  handlers: {},
  addEventListener(type, callback) { (this.handlers[type] ??= []).push(callback); },
  dispatch(type, event = {}) { for (const callback of this.handlers[type] ?? []) callback(event); },
});
const node = () => ({
  ...eventTarget(), style: {}, classList: { toggle() {} }, replaceChildren() {},
  querySelectorAll: () => [], querySelector: () => null,
});
const elements = Object.fromEntries(['screen', 'notice', 'notice-text', 'fps-overlay', 'fps-hint'].map(id => [id, node()]));
class Observer {
  constructor(callback) { this.callback = callback; observers.push(this); }
  observe() {}
  disconnect() { this.callback = null; }
}
class RFB {
  static messages = { pointerEvent(...args) { pointerEvents.push(args); } };
  constructor() {
    this.handlers = {}; this._canvas = { getBoundingClientRect: () => ({ ...canvasRect }) };
    this._rfbConnectionState = 'connected';
    this._fbWidth = 1024; this._fbHeight = 768;
    this._display = {
      absX: x => Math.floor(x * this._fbWidth / canvasRect.width),
      absY: y => Math.floor(y * this._fbHeight / canvasRect.height),
    };
    connections.push(this);
  }
  addEventListener(name, handler) { this.handlers[name] = handler; }
  clipboardPasteFrom(text) { this.pastedText = text; }
  sendKey() {}
  focus() {}
  disconnect() { this.handlers.disconnect?.({ detail: { clean: true } }); }
}
const context = vm.createContext({
  RFB, URL, ResizeObserver: Observer, MutationObserver: Observer,
  requestAnimationFrame(callback) { animationFrames.set(++nextFrame, callback); return nextFrame; },
  cancelAnimationFrame(id) { animationFrames.delete(id); },
  setTimeout(callback) { callback(); },
  document: { getElementById: id => elements[id] },
  window: {
    ...eventTarget(), location: { href: 'http://127.0.0.1/test/index.html' },
    webkit: { messageHandlers: { iControl: { postMessage(event) {
      events.push(event);
      if (event.type === 'connected') videoReady = true;
      if (event.type === 'disconnected') videoReady = false;
      if (event.type === 'fpsViewportRect') nativeViewport = event;
      // FPSController.update clears renderedViewport while videoReady is false.
      if (!videoReady) nativeViewport = null;
    } } } },
  },
});
const overlay = readFileSync(new URL('../Sources/IControlApp/Resources/Viewer/fps-overlay.js', import.meta.url), 'utf8').replace(/^export /gm, '');
const viewer = readFileSync(new URL('../Sources/IControlApp/Resources/Viewer/viewer.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
vm.runInContext(`${overlay}\n${viewer}`, context);
const verifyViewport = () => {
  assert(nativeViewport, 'Connected FPS cursor must have canvas coordinates');
  for (const key of ['width', 'height']) assert.equal(nativeViewport[key], canvasRect[key]);
  assert.equal(nativeViewport.x, canvasRect.left); assert.equal(nativeViewport.y, canvasRect.top);
};
vm.runInContext('window.iControl.setFPSMode(true, {}, true, false); window.iControl.connect("");', context);
connections.at(-1).handlers.connect();
verifyViewport();
const beforeClipboard = events.length;
connections.at(-1).handlers.clipboard?.({ detail: { text: 'Incoming clipboard must stay on iPad' } });
assert.equal(events.length, beforeClipboard, 'Incoming clipboard must not be sent to the Mac event bridge');
vm.runInContext('window.iControl.sendText("Explicit text send");', context);
assert.equal(connections.at(-1).pastedText, 'Explicit text send');
assert(events.findIndex(event => event.type === 'connected') < events.findIndex(event => event.type === 'fpsViewportRect'));
connections.at(-1).disconnect();
assert.equal(nativeViewport, null);
vm.runInContext('window.iControl.connect("");', context);
connections.at(-1).handlers.connect();
verifyViewport();
canvasRect.left = 80; canvasRect.top = 10; canvasRect.width = 800; canvasRect.height = 600;
observers.filter(observer => observer.callback).forEach(observer => observer.callback());
verifyViewport();
vm.runInContext('window.iControl.setFPSMode(true, {}, false, true, true, "F1");', context);
assert.equal(elements['fps-hint'].textContent, '鼠标已呼出 · 左键点击 / 拖动 · F1 恢复转向');
vm.runInContext('window.iControl.setFPSMode(true, {}, false, true, false, "F1");', context);
assert.equal(elements['fps-hint'].textContent, 'FPS 输入已捕获 · F1 呼出鼠标 · F8 释放');

// Ordinary hover follows framebuffer pixels and never sends a VNC touch.
vm.runInContext('window.iControl.setFPSMode(false, {}, false, false);', context);
const hoverEvents = () => events.filter(event => event.type === 'viewerCursor');
const hover = (x = 400, y = 300) => elements.screen.dispatch('mousemove', {
  target: connections.at(-1)._canvas, clientX: canvasRect.left + x, clientY: canvasRect.top + y,
});
const flushFrames = () => {
  const pending = [...animationFrames.values()]; animationFrames.clear();
  pending.forEach(callback => callback());
};
const pointersBeforeHover = pointerEvents.length;
hover(100, 100); hover();
assert.equal(hoverEvents().length, 0, 'Hover should wait for the next animation frame');
assert.equal(animationFrames.size, 1, 'Rapid hover events should be coalesced');
flushFrames();
assert.equal(hoverEvents().at(-1).x, 512 / 1023);
assert.equal(hoverEvents().at(-1).y, 384 / 767);
assert.equal(pointerEvents.length, pointersBeforeHover, 'Hover must not synthesize a touch');
hover(500, 400);
context.window.dispatch('blur');
assert.equal(animationFrames.size, 0, 'Leaving the window must cancel queued hover');
assert.equal(hoverEvents().at(-1).visible, false);
hover(); flushFrames();
elements.screen.dispatch('mouseout', { target: connections.at(-1)._canvas });
assert.equal(hoverEvents().at(-1).visible, false);
hover(); flushFrames(); hover(500, 400);
vm.runInContext('window.iControl.setFPSMode(true, {}, false, false);', context);
assert.equal(animationFrames.size, 0, 'FPS mode must cancel ordinary hover');
assert.equal(hoverEvents().at(-1).visible, false);
hover();
assert.equal(animationFrames.size, 0, 'FPS mode must not publish ordinary hover');
vm.runInContext('window.iControl.setFPSMode(false, {}, false, false);', context);
hover(); flushFrames(); hover(500, 400);
connections.at(-1).disconnect();
assert.equal(animationFrames.size, 0, 'Disconnect must cancel queued hover');
assert.equal(hoverEvents().at(-1).visible, false);
console.log('Viewer lifecycle passed: reconnect, cursor coordinates, mode hints, clipboard isolation, explicit text, coalesced passive hover and cursor cleanup.');
