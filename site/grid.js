// The green floor grid (<canvas class="hx-grid">, behind the hero and the closing section): lines in perspective that
// flow toward the viewer. Each line is drawn by itself, antialiased and faded with distance, so far lines do not break up
// or blink as they move. Still for visitors who ask for reduced motion.
(function () {
  var CELL = 80;       // width of a square at the bottom edge, in px
  var SECONDS = 2.4;   // time for the floor to flow one square
  var ALPHA = 0.34;    // strength of the lines
  var still = matchMedia('(prefers-reduced-motion: reduce)');
  var clamp01 = function (v) { return Math.min(1, Math.max(0, v)); };

  [].forEach.call(document.querySelectorAll('canvas.hx-grid'), function (canvas) {
    var ctx = canvas.getContext('2d'), across = document.createElement('canvas');   // the lines that do not move
    var w = 0, h = 0, dpr = 1, visible = false, frameId = 0;
    // The horizon is a little above the canvas. A point u deep (in camera heights) shows at y = horizon + F / u, and the
    // lines that run into the distance are straight from the middle of the horizon.
    var horizon, F, a, u0;
    var fade = function (y) { var t = clamp01(y / (0.7 * h)); return t * t * (3 - 2 * t); };

    var build = function () {
      dpr = Math.min(devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      if (!w || !h) return;
      canvas.width = across.width = Math.round(w * dpr);
      canvas.height = across.height = Math.round(h * dpr);
      horizon = -0.12 * h;
      var drop = h - horizon;
      F = 2 * drop; u0 = F / drop; a = CELL / drop;                     // a: the side of a square, in camera heights
      var colour = getComputedStyle(canvas).color, g = across.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.strokeStyle = colour; g.lineWidth = 1.25; g.globalAlpha = ALPHA;
      var reach = Math.ceil(w / 2 / (a * (0.15 * h - horizon)));
      g.beginPath();
      for (var j = -reach; j <= reach; j++) {
        g.moveTo(w / 2 + j * a * -horizon, 0);
        g.lineTo(w / 2 + j * a * drop, h);
      }
      g.stroke();
      var mask = g.createLinearGradient(0, 0, 0, h);                    // fade them out with distance
      for (var s = 0; s <= 10; s++) mask.addColorStop(s / 10, 'rgba(0,0,0,' + fade(h * s / 10).toFixed(3) + ')');
      g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.fillStyle = mask; g.fillRect(0, 0, w, h);
      ctx.strokeStyle = colour;
      draw(performance.now());
    };

    var draw = function (now) {
      var phase = still.matches ? 0 : (now / 1000 / SECONDS) % 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
      ctx.drawImage(across, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 1.25;
      for (var i = 0; i < 80; i++) {
        var u = u0 + (i - phase) * a, y = horizon + F / u, gap = F * a / (u * u);
        if (y <= 0 || gap < 4) break;
        ctx.globalAlpha = ALPHA * fade(y) * clamp01((gap - 4) / 12);    // gone before the lines crowd together
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
    };
    var tick = function (now) { frameId = 0; draw(now); run(); };
    var run = function () { if (!frameId && visible && !still.matches && w) frameId = requestAnimationFrame(tick); };

    new ResizeObserver(function () { build(); run(); }).observe(canvas);
    new IntersectionObserver(function (e) { visible = e[0].isIntersecting; run(); }).observe(canvas);
    new MutationObserver(build).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', build);
    still.addEventListener('change', function () { build(); run(); });
  });
})();
