// A panel that scrolls sideways gives a phone reader no sign that there is more to the right, so the columns
// simply look cut off. This marks a scrollable panel with the direction it can still move in, and clears the mark
// once it has been scrolled to that end. It never marks a panel that has nothing hidden, because a fade that
// claims content where there is none is the same mistake as a number that claims a measurement it did not take.
// The scrollable box is not always a .panel: on some views it is an unclassed wrapper div, so the scan has to
// look at the element's own computed overflow instead of guessing from a class name.
const SEL = "div, section, table";

function scrolls(el: HTMLElement): boolean {
  if (el.scrollWidth <= el.clientWidth + 2) return false;
  const ox = getComputedStyle(el).overflowX;
  return ox === "auto" || ox === "scroll";
}

function mark(el: HTMLElement) {
  if (!scrolls(el)) { el.classList.remove("more-right", "more-left"); return; }
  const hiddenRight = el.scrollWidth - el.clientWidth - el.scrollLeft;
  el.classList.toggle("more-right", hiddenRight > 2);
  el.classList.toggle("more-left", el.scrollLeft > 2);
}

/** Watch every scrollable panel on the page, including ones mounted later, and keep their marks current. */
export function watchScrollHints(): () => void {
  const seen = new WeakSet<HTMLElement>();
  const attach = () => {
    document.querySelectorAll<HTMLElement>(SEL).forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      el.addEventListener("scroll", () => mark(el), { passive: true });
      mark(el);
    });
  };
  attach();
  const mo = new MutationObserver(() => attach());
  mo.observe(document.body, { childList: true, subtree: true });
  const onResize = () => document.querySelectorAll<HTMLElement>(SEL).forEach(mark);
  window.addEventListener("resize", onResize);
  // Content arrives after mount (a table fills from a fetch), so a mark taken once at mount can be stale.
  const tick = window.setInterval(onResize, 2000);
  return () => { mo.disconnect(); window.removeEventListener("resize", onResize); window.clearInterval(tick); };
}
