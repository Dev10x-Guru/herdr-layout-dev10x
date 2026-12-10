import { run, setShared, shared, spaces } from "herdr";

// The sessions shown, in order, like a browser's history: the mouse's back and forward
// buttons walk it. Shared, so every dev10x surface walks the same history.
const KEY = "dev10x.history";
const MAX = 100;

const read = () => shared(KEY) ?? { stack: [], at: -1 };

function spaceOf(tabId) {
  return spaces().find((s) => s.tabs.some((t) => t.id === tabId)) ?? null;
}

// A tab was shown. One the history itself showed keeps its place; any other cuts off
// what lay ahead, as following a link does.
export function recordVisit(tabId) {
  const h = read();
  if (h.stack[h.at] === tabId) return;
  const stack = [...h.stack.slice(0, h.at + 1).filter((id) => id !== tabId), tabId].slice(-MAX);
  setShared(KEY, { stack, at: stack.length - 1 });
}

// Steps back (-1) or forward (+1), skipping tabs closed since.
export function walk(step) {
  const h = read();
  for (let i = h.at + step; i >= 0 && i < h.stack.length; i += step) {
    const space = spaceOf(h.stack[i]);
    if (!space) continue;
    setShared(KEY, { ...h, at: i });
    run("space.select", { id: space.id });
    run("tab.select", { id: h.stack[i] });
    return;
  }
}

// The mouse's side buttons anywhere in the window, terminals included. Window-wide, so only
// one part may listen, or each press would step once per part.
export function historyButtons(el) {
  return el.on_window_mouse_up("back", (_e, cx) => { walk(-1); cx.notify(); })
    .on_window_mouse_up("forward", (_e, cx) => { walk(1); cx.notify(); });
}
