(() => {
  addEventListener("mouseup", (event) => {
    const step = event.button === 3 ? -1 : event.button === 4 ? 1 : 0;
    if (step) setTimeout(() => event.defaultPrevented || history.go(step));
  }, true);
  if (window !== window.top) return;
  const swipe = (function swipeTracker(distance, gap) {
  let gesture = { dx: 0, dy: 0, at: -Infinity, over: false };
  return {
    hold: (time) => {
      gesture = { dx: 0, dy: 0, at: time, over: true };
    },
    wheel: ({ dx, dy, time, pageScrolls }) => {
      if (time - gesture.at > gap) gesture = { dx: 0, dy: 0, at: time, over: false };
      gesture.at = time;
      if (gesture.over) return null;
      if (pageScrolls) {
        gesture.over = true;
        return null;
      }
      gesture.dx += dx;
      gesture.dy += dy;
      if (Math.abs(gesture.dx) < distance || Math.abs(gesture.dx) < 2 * Math.abs(gesture.dy)) return null;
      gesture.over = true;
      return gesture.dx < 0 ? "back" : "forward";
    },
  };
})(120, 250);
  swipe.hold(performance.now());
  addEventListener("pageshow", (event) => event.persisted && swipe.hold(event.timeStamp));
  const scrolls = (node, dx) => {
    for (let el = node instanceof Element ? node : null; el; el = el.parentElement) {
      const root = el === document.scrollingElement;
      if (!root && !/auto|scroll|overlay/.test(getComputedStyle(el).overflowX)) continue;
      if (el.scrollWidth <= el.clientWidth) continue;
      if (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true;
    }
    return false;
  };
  addEventListener("wheel", (event) => {
    if (event.ctrlKey || event.defaultPrevented || event.deltaMode !== 0) return;
    const pageScrolls = Math.abs(event.deltaX) > Math.abs(event.deltaY) && scrolls(event.target, event.deltaX);
    const go = swipe.wheel({ dx: event.deltaX, dy: event.deltaY, time: event.timeStamp, pageScrolls });
    if (go === "back") history.back();
    else if (go === "forward") history.forward();
  }, { passive: true });
})()
