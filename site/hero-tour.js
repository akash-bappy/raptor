// The hero's 3D scroll tour. Skipped for reduced motion.
(function () {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var tour = document.querySelector('[data-tour]');
  if (!tour) return;
  var root = document.documentElement;
  var clamp01 = function (v) { return Math.min(1, Math.max(0, v)); };
  var ease = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  var smooth = function (t) { return t * t * (3 - 2 * t); };

  // The track is as tall as its steps need; its sticky child holds the viewer and the captions. The page scroll is read
  // as one number, x: -1 at the top of the page, 0 where the viewer pins, then one unit per step. The model turns along
  // one unbroken path over x, closing in on each part in turn with the rest nearly clear; the last step shows the whole
  // drone again (the exploded view is on the Airframe page). On wide screens the model starts in the right half of the
  // hero, beside the text, and comes down to the centre as the text scrolls up and fades. The
  // viewer is pinned there from the top of the page, so only this script moves the model and nothing chases the scroll.
  var track = tour.querySelector('.tour-track'), steps = [].slice.call(tour.querySelectorAll('.tour-steps li'));
  var copy = tour.querySelector('.hx-copy'), specs = tour.querySelector('.hx-specs'), view = tour.querySelector('.tour-view');
  // the height of the first screen's content on wide screens, from the top of the text to the foot of the specs
  var headHeight = function () { return specs.getBoundingClientRect().bottom - copy.getBoundingClientRect().top; };
  var viewer = document.getElementById('model-viewer'), header = document.querySelector('.top'), wideMq = matchMedia('(min-width: 861px)');
  var countEl = tour.querySelector('.tour-count b'), totalEl = tour.querySelector('.tour-count span');
  var rail = tour.querySelector('.tour-rail i'), cur, queued = false;
  var n = steps.length, target = -1, shown = null, frameId = 0, last = 0;
  var place = { wide: false, x: 0, y: 0, near: 1, far: 1.35, band: 0 };   // where the model starts and how large, from the layout
  var grid = tour.querySelector('.hx-grid');

  // On wide screens the hero opens over the upper part of the screen. Below it shows the start of what follows the tour (a
  // copy, for show only), which scrolling pushes down and away as the hero grows to the full screen.
  var peek = document.createElement('div');
  peek.className = 'hx-peek';
  peek.setAttribute('aria-hidden', 'true');
  peek.setAttribute('inert', '');
  var ticker = document.querySelector('.ticker');
  if (ticker) peek.appendChild(ticker.cloneNode(true));
  var next = document.createElement('div');
  next.className = 'wrap pr hx-next';
  [].forEach.call(document.querySelectorAll('#flight .eyebrow, #flight h2, #flight .sub'), function (el) { next.appendChild(el.cloneNode(true)); });
  peek.appendChild(next);
  [].forEach.call(peek.querySelectorAll('[id], .rv'), function (el) { el.removeAttribute('id'); el.classList.remove('rv'); });
  tour.querySelector('.tour-sticky').appendChild(peek);
  var pad = function (v) { return (v < 10 ? '0' : '') + v; };
  tour.classList.add('tour-on');
  totalEl.textContent = pad(n);

  // Where the model is seen from: [degrees round from the front, degrees above level]. REST is the view beside the text;
  // each step names its own (data-turn, data-tilt in partials/hero_steps.html), reached at the middle of the step. The
  // view follows a smooth curve through these, so it never stops or jerks. It lingers at each, while the caption is read,
  // and does most of its turning while one part fades into the next: DWELL is how strongly (0: an even pace; below 1,
  // or it would stop). A step can set its own (data-linger). Turns that all go
  // one way look best (over 360 is fine); where a value turns back it eases to rest there, not past.
  var REST = [43, 24, 1], DWELL = 0.65;
  var angle = function (li) { return [+li.dataset.turn, +li.dataset.tilt, +(li.dataset.zoom || 1)]; };   // data-zoom: nearer
  var linger = function (li) { return li.dataset.linger ? +li.dataset.linger : DWELL; };
  var keys = [{ x: -1, v: REST, linger: DWELL }].concat(steps.map(function (li, i) { return { x: i + 0.5, v: angle(li), linger: linger(li) }; }));
  keys.push({ x: n, v: keys[n].v, linger: keys[n].linger });             // the last view is held to the end
  keys.forEach(function (key, i) {                                        // the slope of the curve at each key
    var a = keys[i - 1] || key, b = keys[i + 1] || key;
    key.d = [0, 1, 2].map(function (j) {                                  // level at the ends and where it turns back
      return (key.v[j] - a.v[j]) * (b.v[j] - key.v[j]) <= 0 ? 0 : (b.v[j] - a.v[j]) / (b.x - a.x);
    });
  });
  var path = function (x) {                                               // cubic Hermite between the two nearest keys
    var i = 0;
    while (i < keys.length - 2 && x > keys[i + 1].x) i++;
    var a = keys[i], b = keys[i + 1], h = b.x - a.x, s = clamp01((x - a.x) / h);
    // the pace at each end is 1 less that key's linger: slow near a key that lingers, quicker between
    s -= ((a.linger + b.linger) / 4 * Math.sin(2 * Math.PI * s) + (a.linger - b.linger) / 2 * Math.sin(Math.PI * s)) / Math.PI;
    var s2 = s * s, s3 = s2 * s;
    return [0, 1, 2].map(function (j) {
      return (2 * s3 - 3 * s2 + 1) * a.v[j] + (s3 - 2 * s2 + s) * h * a.d[j] + (3 * s2 - 2 * s3) * b.v[j] + (s3 - s2) * h * b.d[j];
    });
  };
  // HALF: how far either side of a step's start the focus moves from one part to the next (the rest of the step it holds)
  var HALF = 0.34;
  var part = function (i) { return (steps[i] && steps[i].dataset.part) || null; };

  // What follows x: the captions, the view and the focus.
  var draw = function (x) {
    var k = x < 0 ? -1 : Math.min(n - 1, Math.floor(x)), li = k >= 0 ? steps[k] : null;
    rail.style.transform = 'scaleX(' + clamp01(x / n).toFixed(4) + ')';
    if (li !== cur) {
      tour.classList.toggle('at-hero', !li);
      steps.forEach(function (s, j) { s.classList.toggle('on', j === k); });
      if (li) countEl.textContent = pad(k + 1);
      cur = li;
    }
    // wide screens: from beside the text (x = -1) down to the centre (x = 0)
    var q = smooth(clamp01(x + 1));
    view.style.translate = place.wide ? ((1 - q) * place.x).toFixed(1) + 'px ' + ((1 - q) * place.y).toFixed(1) + 'px' : '';
    // the hero grows: what was below it slides out, and the floor comes down with its lower edge
    peek.style.translate = '0 ' + (q * 100).toFixed(2) + '%';
    peek.style.visibility = q > 0.999 ? 'hidden' : '';
    if (grid) grid.style.transform = place.wide && q < 1 ? 'translateY(' + (-(1 - q) * place.band).toFixed(1) + 'px) scaleY(' + (0.6 + 0.4 * q).toFixed(3) + ')' : '';
    var api = viewer && viewer.mvApi;
    if (!api) return;
    var v = path(x);
    // never nearer than 1.02: any more and a tall view of the drone runs under the header
    api.frame(place.wide ? Math.max(1.02, (place.near + (place.far - place.near) * q) / v[2]) : 1.1);
    var b = Math.min(n - 1, Math.max(0, Math.round(x)));     // b: the nearest change of part
    api.view(v[0], v[1]);
    api.focus(part(b - 1), part(b), smooth(clamp01((x - b + HALF) / (2 * HALF))));
  };
  // x glides after the scroll position, so the notches of a mouse wheel do not show; it stops drawing once it arrives.
  var tick = function (now) {
    frameId = 0;
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    shown += (target - shown) * (1 - Math.exp(-dt * 7));
    if (Math.abs(target - shown) < 0.002) shown = target;
    draw(shown);
    if (shown === target) last = 0; else frameId = requestAnimationFrame(tick);
  };

  // What is read from the page on each scroll and resize: how far it has scrolled, and the sizes the model is placed by.
  // On wide screens the viewer is pinned from the top of the page (css/08-tour.css) and the first --lead pixels of
  // scrolling, the height of the text and specs, bring the model to the centre. On phones the text is above the viewer.
  var update = function () {
    queued = false;
    var wide = wideMq.matches;
    var hdr = header ? header.offsetHeight : 0;
    root.style.setProperty('--hdr', hdr + 'px');
    track.style.setProperty('--steps', n);
    var lead = wide ? headHeight() : 0;
    tour.style.setProperty('--lead', lead + 'px');
    var r = track.getBoundingClientRect(), off = hdr - r.top, span = r.height - (innerHeight - hdr) - lead;
    var p = span > 0 ? clamp01((off - lead) / span) : 0;
    // q: how far the model has come from the hero (0) to its place in the tour (1)
    var pin = wide ? lead : r.top + scrollY - hdr;
    var q = pin > 0 ? clamp01(scrollY / pin) : 1;
    target = q < 1 ? q - 1 : p * n;
    copy.style.opacity = wide ? (1 - clamp01((q - 0.05) / 0.7)).toFixed(3) : '';
    specs.style.opacity = wide ? (1 - clamp01(q / 0.3)).toFixed(3) : '';     // sooner: the model crosses them on its way down
    // in the hero the model is in the middle of the right half, level with the text, as large as the half allows in
    // width and in the text's height (at 1 the drone is about 0.9 of the view's height wide); in the tour it is farther
    // away, to leave room for the captions.
    var box = copy.getBoundingClientRect(), half = box.width;
    place.wide = wide;
    place.x = box.right + 48 + half / 2 - view.clientWidth / 2;
    place.y = (copy.offsetHeight - view.clientHeight) / 2;
    place.near = Math.max(1, 0.9 * view.clientHeight / Math.min(half, copy.offsetHeight * 1.1));
    place.band = wide ? Math.max(0, view.clientHeight - lead) : 0;
    peek.style.height = place.band + 'px';
    place.far = view.clientWidth / view.clientHeight < 1.75 ? 1.6 : 1.35;

    if (shown === null) { shown = target; draw(shown); }                  // no glide on arriving in the middle of the page
    else if (!frameId) frameId = requestAnimationFrame(tick);
  };
  var queue = function () { if (!queued) { queued = true; requestAnimationFrame(update); } };

  // Previous and next (the buttons, and the arrow keys): scroll to the middle of a step, so the same path is followed as
  // by hand. -1 is the top of the page, n what follows the tour. A wheel or a finger takes over at once.
  var goal = null, flight = 0;
  var stop = function () { cancelAnimationFrame(flight); flight = 0; goal = null; };
  var scrollFor = function (i) {
    var hdr = header ? header.offsetHeight : 0;
    if (i < 0) return 0;
    if (i >= n) return tour.getBoundingClientRect().bottom + scrollY - hdr;
    var r = track.getBoundingClientRect(), lead = wideMq.matches ? headHeight() : 0;
    return r.top + scrollY - hdr + lead + (i + 0.5) / n * (r.height - (innerHeight - hdr) - lead);
  };
  var go = function (d) {
    var from = goal !== null ? goal : Math.max(-1, Math.min(n - 1, Math.floor(target)));   // presses add up
    var to = Math.max(-1, Math.min(n, from + d));
    cancelAnimationFrame(flight);
    goal = to;
    var y0 = scrollY, y1 = scrollFor(to), t0 = null;
    var move = function (now) {
      if (t0 === null) t0 = now;
      var t = clamp01((now - t0) / 900);
      scrollTo({ top: y0 + (y1 - y0) * ease(t), behavior: 'instant' });
      if (t < 1) flight = requestAnimationFrame(move); else stop();
    };
    flight = requestAnimationFrame(move);
  };
  [].forEach.call(tour.querySelectorAll('.tour-nav button'), function (b) {
    b.addEventListener('click', function () { go(+b.dataset.go); });
  });
  addEventListener('wheel', stop, { passive: true });
  addEventListener('touchmove', stop, { passive: true });
  addEventListener('keydown', function (e) {
    var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.target !== document.body && !e.target.closest('.tour-nav')) return;
    if (target < 0 || tour.getBoundingClientRect().bottom < innerHeight / 2) return;   // only while the tour is on screen
    e.preventDefault();
    go(d);
  });
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  if (document.fonts) document.fonts.ready.then(queue);                  // the text's height can change with its font
  if (viewer) viewer.addEventListener('mv-ready', function () { update(); draw(shown); });
  update();
})();
