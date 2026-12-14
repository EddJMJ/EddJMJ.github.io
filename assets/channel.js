// Channel change between pages, like switching a TV channel.
// A link with data-channel rolls the page away into static, then opens its page;
// the page that opens rolls in out of the same static. With reduced motion it is a plain cut.
(function () {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const KEY = "channel-change";
  const root = document.documentElement;

  function overlay() {
    const el = document.createElement("div");
    el.className = "channel";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = "<canvas></canvas><i class=\"roll\"></i>";
    document.body.append(el);
    const cv = el.querySelector("canvas"), ctx = cv.getContext("2d"), CELL = 3;
    const w = Math.ceil(innerWidth / CELL), h = Math.ceil(innerHeight / CELL);
    cv.width = w; cv.height = h;
    const img = ctx.createImageData(w, h);
    let on = true;
    (function frame() {
      if (!on) return;
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = Math.random() < 0.5 ? 70 : 235;
        d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = Math.random() < 0.7 ? 255 : 0;
      }
      ctx.putImageData(img, 0, 0);
      requestAnimationFrame(frame);
    })();
    return { el, stop() { on = false; el.remove(); } };
  }

  // leaving: roll out, then go
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-channel]");
    if (!a || reduce || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    try { sessionStorage.setItem(KEY, "1"); } catch (_) {}
    overlay();
    root.classList.add("tuning-out");
    setTimeout(() => { location.href = a.href; }, 520);
  });

  // arriving: roll in out of the static
  let flag = null;
  try { flag = sessionStorage.getItem(KEY); sessionStorage.removeItem(KEY); } catch (_) {}
  if (flag && !reduce) {
    const o = overlay();
    root.classList.add("tuning-in");
    setTimeout(() => { o.stop(); root.classList.remove("tuning-in"); }, 620);
  }

  // coming back with the browser's back button: clear a half-finished roll
  addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    root.classList.remove("tuning-out", "tuning-in");
    document.querySelectorAll(".channel").forEach((x) => x.remove());
  });
})();
