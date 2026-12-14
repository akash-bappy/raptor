// Count-up numbers, scroll reveals and card spotlights. Skipped for reduced motion.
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

  document.querySelectorAll('.explore a, .mini a').forEach(function (a) {
    a.addEventListener('pointermove', function (e) {
      var r = a.getBoundingClientRect();
      a.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      a.style.setProperty('--my', (e.clientY - r.top) + 'px');
    });
  });
})();
