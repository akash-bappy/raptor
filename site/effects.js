// Count-up numbers, scroll reveals, card spotlights and the typed missions in the hero. Skipped for reduced motion.
(function () {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
  var root = document.documentElement;
  root.classList.add('pjs');

  function onView(els, fn, margin) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); fn(e.target); } });
    }, { rootMargin: margin || '0px 0px -12% 0px' });
    els.forEach(function (el) { io.observe(el); });
  }

  var counts = document.querySelectorAll('[data-count]');
  counts.forEach(function (el) {
    var dp = (el.dataset.count.split('.')[1] || '').length;
    el.textContent = (0).toFixed(dp);
  });
  onView(counts, function (el) {
    var to = parseFloat(el.dataset.count), dp = (el.dataset.count.split('.')[1] || '').length;
    var start = performance.now(), dur = 1500;
    function frame(now) {
      var t = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - t, 3);
      el.textContent = (to * e).toFixed(dp);
      if (t < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });

  onView(document.querySelectorAll('.rv'), function (el) { el.classList.add('in'); });

  // The missions in the hero: each is typed, held, then deleted for the next. It waits for the intro, and stops while it is
  // off screen or under the pointer. Screen readers get the whole list once, not the typing.
  document.querySelectorAll('[data-type]').forEach(function (el) {
    var out = el.firstElementChild, lines = [out.textContent].concat(el.dataset.type.split('|'));
    var i = 0, n = lines[0].length, del = true, seen = false, over = false, timer = 0;
    var all = document.createElement('span');
    all.className = 'sr-only';
    all.textContent = lines.join(', ');
    el.insertBefore(all, out);
    out.setAttribute('aria-hidden', 'true');
    function step() {
      timer = 0;
      if (!seen || over) return;
      var wait;
      if (del && n === 0) { del = false; i = (i + 1) % lines.length; wait = 260; }
      else if (!del && n === lines[i].length) { del = true; wait = 2000; }
      else { n += del ? -1 : 1; out.textContent = lines[i].slice(0, n); wait = del ? 32 : 55 + Math.random() * 50; }
      el.classList.toggle('typing', wait < 2000);                  // the cursor is solid while it types, and blinks while it waits
      timer = setTimeout(step, wait);
    }
    function go(ms) { if (!timer) timer = setTimeout(step, ms); }
    el.parentNode.addEventListener('pointerenter', function () { over = true; });
    el.parentNode.addEventListener('pointerleave', function () { over = false; go(400); });
    function start() {
      new IntersectionObserver(function (e) { seen = e[e.length - 1].isIntersecting; if (seen) go(2400); }).observe(el);
    }
    if (root.classList.contains('intro')) document.addEventListener('intro-done', start, { once: true }); else start();
  });

  document.querySelectorAll('.explore a, .mini a').forEach(function (a) {
    a.addEventListener('pointermove', function (e) {
      var r = a.getBoundingClientRect();
      a.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      a.style.setProperty('--my', (e.clientY - r.top) + 'px');
    });
  });
})();
