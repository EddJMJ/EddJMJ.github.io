// Static and glitch that react to scroll.
// Scroll fast and a layer of TV static and scanlines rises over the page, with a few torn bands;
// stop and it settles back to nothing. Images and section heads glitch once as they enter the screen.
// Nothing runs for visitors who ask for reduced motion, and the page reads the same with scripting off.
(function () {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const root = document.documentElement;
  root.classList.add("motion");

  // ── scroll static: one fixed low-resolution canvas, drawn only while there is noise to show ──
  const cv = document.createElement("canvas");
  cv.className = "scroll-static";
  cv.setAttribute("aria-hidden", "true");
  const lines = document.createElement("div");
  lines.className = "scroll-lines";
  lines.setAttribute("aria-hidden", "true");
  document.body.append(cv, lines);

  const ctx = cv.getContext("2d");
  const CELL = 3;
  const MAX = 0.4;        // medium: the work stays readable at full noise
  let w, h, img;
  function size() {
    w = Math.ceil(innerWidth / CELL); h = Math.ceil(innerHeight / CELL);
    cv.width = w; cv.height = h;
    img = ctx.createImageData(w, h);
  }
  size();
  addEventListener("resize", size);

  function paint(level) {
    const d = img.data;
    const density = 0.15 + level * 0.35;
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.random() < 0.5 ? 90 : 235;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = Math.random() < density ? 255 : 0;
    }
    // torn bands: a few rows of solid noise when the scroll is fast
    const bands = level > 0.35 ? 1 + Math.floor(Math.random() * 3) : 0;
    for (let b = 0; b < bands; b++) {
      const y0 = Math.floor(Math.random() * h), bh = 1 + Math.floor(Math.random() * 6);
      for (let y = y0; y < Math.min(h, y0 + bh); y++) {
        for (let x = 0; x < w; x++) {
          const k = (y * w + x) * 4;
          d[k] = d[k + 1] = d[k + 2] = Math.random() < 0.7 ? 235 : 120;
          d[k + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  let level = 0, lastY = scrollY, lastT = performance.now(), running = false;
  function set(l) {
    cv.style.opacity = (l * MAX).toFixed(3);
    lines.style.opacity = (l * 0.9).toFixed(3);
    root.style.setProperty("--noise", l.toFixed(3));
  }
  function tick() {
    level *= 0.9;
    if (level < 0.02) { level = 0; set(0); running = false; return; }
    paint(level); set(level);
    requestAnimationFrame(tick);
  }
  addEventListener("scroll", () => {
    const t = performance.now();
    const v = Math.abs(scrollY - lastY) / Math.max(16, t - lastT);   // px per ms
    lastY = scrollY; lastT = t;
    level = Math.min(1, Math.max(level, v * 0.28));
    if (!running && level > 0.02) { running = true; requestAnimationFrame(tick); }
  }, { passive: true });

  // ── entry glitch: each image and section head jumps once as it arrives ──
  const targets = document.querySelectorAll("main img, .work img, .plate img, .grid img, main h2, .work h2, .quote blockquote");
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add("glitch-in");
      io.unobserve(e.target);
    }
  }, { threshold: 0.2 });
  targets.forEach((el) => io.observe(el));
})();
