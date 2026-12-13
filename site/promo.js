// Home page effects, loaded by the hero section. Everything here is an enhancement: the text is already in the
// page, and a visitor who asks for reduced motion, or whose browser lacks IntersectionObserver, gets it as is.
//   [data-tour]      the 3D section: the viewer stays pinned while scrolling explodes it and steps through its parts
//   [data-count]     counts up from 0 to its own value when it comes into view
//   .rv              fades and slides in when it comes into view (hidden only once this script has run)
//   .explore a, .mini a  a spotlight that follows the pointer
// Before all that, the hero intro builds the name from the full form; it runs only if the hero marked the page
// with html.intro (not for reduced motion).

// ---- hero intro ---------------------------------------------------------------------------------
// 1. The words of the full form fade in one after another, in their two rows under the name.
// 2. Their first letters light up and a copy of each rises out of its word into its place in RAPTOR, growing on the
//    way. The copy is set in the title's own font and lands exactly on the title's letter, which then takes over, so
//    the landing has no seam; it starts as small as the initial, over it, as the initial dims.
//    While they fly, "Project" fades in above the name, its letters closing up.
// 3. As the last letter lands the title glitches once and the headline, text and buttons rise in. Then each letter
//    of the name and its initial in the full form glow together, one pair after another, and fade back together.
//    The sweep comes back now and then, and when the pointer moves over the name.
(function () {
  var root = document.documentElement;
  if (!root.classList.contains('intro')) return;
  var $$ = function (el, q) { return el ? Array.prototype.slice.call(el.querySelectorAll(q)) : []; };
  var head = document.querySelector('.hx-head'), words = $$(head, '.hx-full .fw'), letters = $$(head, '.tl');
  var pre = $$(head, '.hx-pre'), rise = $$(document, '.hx .hx-rise');
  function show(el) { el.classList.add('on'); }
  if (!head || words.length !== letters.length) {
    words.concat(letters, pre, rise).forEach(show);
    return root.classList.remove('intro');
  }
  var initials = words.map(function (w) { return w.firstChild; });

  var at = function (fn, ms) { setTimeout(fn, ms); };
  var IN = 200, STEP = 150, FLY = IN + words.length * STEP + 650, GAP = 95, DUR = 800;
  words.forEach(function (w, i) { at(function () { show(w); }, IN + i * STEP); });
  at(function () { initials.forEach(function (b) { b.classList.add('glow'); }); }, FLY - 300);

  // The ink box of a letter drawn in a given font, relative to the top left of the letter's line box.
  var ctx = document.createElement('canvas').getContext('2d');
  function ink(el, rect) {
    var cs = getComputedStyle(el);
    ctx.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    var m = ctx.measureText(el.textContent), base = (rect.height + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
    var w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    return { cx: -m.actualBoundingBoxLeft + w / 2, cy: base - m.actualBoundingBoxAscent + h / 2, h: h };
  }

  var landed = 0;
  function fly() {
    at(function () { pre.forEach(show); }, DUR * 0.45);     // "Project" fades in as the name forms
    var hb = head.getBoundingClientRect(), title = getComputedStyle(letters[0]);
    words.forEach(function (w, i) {
      var b = initials[i], s = b.getBoundingClientRect(), t = letters[i].getBoundingClientRect();
      var from = ink(b, s), to = ink(letters[i], t);
      var ax = s.left + from.cx - (t.left + to.cx), ay = s.top + from.cy - (t.top + to.cy), k0 = from.h / to.h;
      at(function () {
        var c = document.createElement('span');
        c.className = 'hx-fly';
        c.setAttribute('aria-hidden', 'true');
        c.textContent = letters[i].textContent;
        c.style.cssText = 'font:' + title.fontWeight + ' ' + title.fontSize + '/' + t.height + 'px ' + title.fontFamily +
          ';letter-spacing:0;left:' + (t.left - hb.left) + 'px;top:' + (t.top - hb.top) + 'px;transform-origin:' + to.cx + 'px ' + to.cy + 'px';
        head.appendChild(c);
        b.classList.remove('glow');
        b.classList.add('sent');
        at(function () { b.classList.remove('sent'); }, 80);
        var a = c.animate([
          { transform: 'translate(' + ax + 'px,' + ay + 'px) scale(' + k0 + ')', opacity: 0 },
          { opacity: 1, offset: 0.12 },
          { transform: 'translate(' + (ax * 0.45 - 16) + 'px,' + (ay * 0.4) + 'px) scale(' + (k0 + (1 - k0) * 0.5) + ')', offset: 0.55 },
          { transform: 'none', opacity: 1 },
        ], { duration: DUR, easing: 'cubic-bezier(.65, 0, .25, 1)', fill: 'forwards' });
        a.onfinish = function () {                                    // same glyph, same place: swap in the real one
          letters[i].classList.add('on', 'land');
          c.remove();
          at(function () { letters[i].classList.remove('land'); }, 120);
          if (++landed === letters.length) done();
        };
      }, i * GAP);
    });
  }
  // the copies must be measured in the title's font, so wait for it (briefly) if it is still loading
  at(function () {
    var ready = document.fonts ? document.fonts.load('900 64px "RAPTOR Title"') : Promise.resolve();
    Promise.race([ready, new Promise(function (r) { setTimeout(r, 700); })]).then(fly, fly);
  }, FLY);

  // one pair after another: a letter of the name and its initial glow together, then fade back together
  var sweeping = false;
  function sweep() {
    if (sweeping) return;
    sweeping = true;
    letters.forEach(function (l, i) {
      at(function () { l.classList.add('lit'); initials[i].classList.add('lit'); }, i * 220);
      at(function () { l.classList.remove('lit'); initials[i].classList.remove('lit'); }, i * 220 + 520);
    });
    at(function () { sweeping = false; }, letters.length * 220 + 1400);
  }

  // Done: the glitch starts with a burst, the copy below rises in, then the first sweep.
  function done() {
    rise.forEach(function (el, i) {
      el.style.transitionDelay = (80 + i * 130) + 'ms';
      show(el);
      at(function () { el.style.transitionDelay = ''; }, 1200 + i * 130);
    });
    root.classList.remove('intro');
    document.dispatchEvent(new Event('intro-done'));            // the 3D model may load now
    at(sweep, 600);
    setInterval(function () { if (!document.hidden) sweep(); }, 9000);
    head.querySelector('.hx-title').addEventListener('pointerenter', sweep);
  }
})();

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
  var clamp01 = function (v) { return Math.min(1, Math.max(0, v)); };
  var ease = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };

  // ---- the 3D scroll tour, in the hero ------------------------------------------------------------
  // The track is as tall as the steps need; its sticky child holds the viewer and the step panel. Scroll position
  // picks the step; within an "in" or "out" step it scrubs the explode, so the parts move with the scroll. On wide
  // screens the first stretch belongs to the hero text: the model stays whole and spins, raised to sit level with
  // the text, while the text scrolls up and fades; then it settles to the middle and the panel shows (.at-hero
  // until then). On phones the text comes before the
  // track, so the steps start at once.
  var tour = document.querySelector('[data-tour]');
  if (tour) {
    var track = tour.querySelector('.tour-track'), steps = tour.querySelectorAll('.tour-steps li');
    var copy = tour.querySelector('.hx-copy'), sticky = tour.querySelector('.tour-sticky'), wideMq = matchMedia('(min-width: 861px)');
    var viewer = document.getElementById('model-viewer'), header = document.querySelector('.top');
    var countEl = tour.querySelector('.tour-count b'), totalEl = tour.querySelector('.tour-count span');
    var rail = tour.querySelector('.tour-rail i'), cur = -1, queued = false;
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    tour.classList.add('tour-on');
    totalEl.textContent = pad(steps.length);

    var update = function () {
      queued = false;
      var wide = wideMq.matches, lead = wide ? 1 : 0, n = steps.length + lead;
      var hdr = header ? header.offsetHeight : 0;
      root.style.setProperty('--hdr', hdr + 'px');
      track.style.setProperty('--steps', n);
      var r = track.getBoundingClientRect(), span = r.height - (innerHeight - hdr);
      var p = span > 0 ? clamp01((hdr - r.top) / span) : 0;
      var f = p * n, i = Math.min(n - 1, Math.floor(f)), t = clamp01((f - i) / 0.75), k = i - lead;
      var li = k >= 0 ? steps[k] : null, ex = li ? li.dataset.explode : '0';
      var e = ex === 'in' ? ease(t) : ex === 'out' ? 1 - ease(t) : Number(ex) || 0;
      copy.style.opacity = wide ? (1 - clamp01((f - 0.35) / 0.5)).toFixed(3) : '';
      // raise the model to sit level with the hero text, which starts at the top of the pinned area
      tour.style.setProperty('--lift', wide ? Math.min(0, (copy.offsetHeight - sticky.clientHeight) / 2) + 'px' : '0px');
      rail.style.transform = 'scaleX(' + clamp01((f - lead) / steps.length).toFixed(4) + ')';
      if (i !== cur) {
        tour.classList.toggle('at-hero', !li);
        steps.forEach(function (s, j) { s.classList.toggle('on', j === k); });
        if (li) countEl.textContent = pad(k + 1);
        cur = i;
      }
      var api = viewer && viewer.mvApi;
      if (api) { api.select(li && li.dataset.part || null); api.explode(e); }
    };
    var queue = function () { if (!queued) { queued = true; requestAnimationFrame(update); } };
    addEventListener('scroll', queue, { passive: true });
    addEventListener('resize', queue);
    if (viewer) viewer.addEventListener('mv-ready', update);
    update();
  }

  // ---- numbers, reveals and card spotlights -----------------------------------------------------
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
