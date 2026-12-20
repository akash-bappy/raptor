// Navigation page: the room tour, replayed from the two paths already drawn in its SVG (written by tools/export_replay.py).
// Without JavaScript, on paper and before anyone presses anything under reduced motion, the finished picture stays.
(function () {
  var box = document.getElementById('tour');
  if (!box) return;
  var main = document.getElementById('top');
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var find = function (s) { return box.querySelector(s); };
  var lines = ['.t', '.e'].map(find), dots = ['.dot-t', '.dot-e'].map(find);
  var full = lines.map(function (l) { return l.getAttribute('points').split(' '); });
  var err = box.dataset.err.split(',').map(Number), dist = box.dataset.dist.split(',').map(Number), rate = +box.dataset.rate;
  var ctl = find('.tour-ctl'), btn = ctl.querySelector('button'), range = ctl.querySelector('input');
  var now = { time: find('.now-time'), dist: find('.now-dist'), err: find('.now-err') }, cursor = find('.cursor');
  var last = err.length - 1, SECONDS = 25;                 // the whole flight, however long it was
  var at = last, playing = false, started = false, held = false, frame = 0, then = 0;

  function show(i) {
    var n = Math.round(i), s = Math.floor(n / rate), min = Math.floor(s / 60), sec = s % 60;
    lines.forEach(function (l, k) {
      l.setAttribute('points', full[k].slice(0, n + 1).join(' '));
      dots[k].setAttribute('transform', 'translate(' + full[k][n] + ')');
    });
    now.time.textContent = min + ':' + (sec < 10 ? '0' : '') + sec;
    now.dist.textContent = dist[n] + '\u00a0m';
    now.err.textContent = (err[n] / 100).toFixed(2) + '\u00a0m';
    cursor.setAttribute('d', 'M' + (n * 1000 / last) + ' 0V100');
    range.value = n;
    range.setAttribute('aria-valuetext', min + (min === 1 ? ' minute ' : ' minutes ') + sec + ' seconds');
  }
  function label() { btn.textContent = playing ? 'Pause' : at >= last ? 'Replay' : 'Play'; }
  function stop() { playing = false; cancelAnimationFrame(frame); label(); }
  function step(t) {
    at = Math.min(last, at + Math.max(0, t - then) / 1000 * last / SECONDS);
    then = t;
    show(at);
    if (at >= last) stop(); else frame = requestAnimationFrame(step);
  }
  function play() {
    if (at >= last) at = 0;
    cancelAnimationFrame(frame);
    playing = true;
    then = performance.now();
    frame = requestAnimationFrame(step);
    label();
  }

  ctl.hidden = false;
  btn.addEventListener('click', function () { started = true; held = false; if (playing) stop(); else play(); });
  range.addEventListener('input', function () { started = true; held = false; stop(); at = +range.value; show(at); label(); });
  document.addEventListener('motionchange', function () { if (main.classList.contains('still')) { held = false; stop(); } });
  addEventListener('beforeprint', function () { stop(); at = last; show(at); label(); });
  label();
  if (still || !('IntersectionObserver' in window)) return;

  // It plays once by itself when it comes into view, and waits while it is off screen.
  at = 0;
  show(at);
  label();
  new IntersectionObserver(function (entries) {
    var seen = entries[entries.length - 1].isIntersecting;
    if (seen && (held || !started) && !main.classList.contains('still')) { started = true; held = false; play(); }
    else if (!seen && playing) { held = true; stop(); }
  }, { threshold: 0.5 }).observe(find('.tour-map'));
})();
