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
  // Where each part is shown, on wide screens. The viewer is told, for each step, the rectangle of the screen that its
  // caption leaves free: the window, less a margin and the page buttons, and less the caption's own side (a caption at
  // the left or right takes that side, unless it is in a corner; one at the bottom or top, that edge; the step with two takes the middle). It then
  // sizes and places the part so that it fills FILL of it, or the step's data-fill, and sits in the middle of it.
  var GAP = 24, NAV = 84, FILL = 0.68, fits = [];
  var layout = function (el) {                         // where a caption sits in the panel, without the slide it comes in with
    var x = 0, y = 0, px = function (v, size) { return !v || v === 'none' ? 0 : /%$/.test(v) ? parseFloat(v) / 100 * size : parseFloat(v); };
    for (var e = el; e && e !== panel; e = e.offsetParent) {
      var move = getComputedStyle(e).translate.split(' ');
      x += e.offsetLeft + px(move[0], e.offsetWidth);
      y += e.offsetTop + px(move[1], e.offsetHeight);
    }
    return [x, y, x + el.offsetWidth, y + el.offsetHeight];
  };
  var fitOf = function (i) {
    var li = steps[i];
    if (!li || !wideMq.matches) return null;
    var W = panel.clientWidth, H = panel.clientHeight, d = li.dataset, area = [GAP, GAP, W - GAP, H - NAV];
    var cards = (d.side === 'both' ? [].slice.call(li.children) : [li]).map(layout);
    var corner = 'low' in d || 'high' in d;            // a caption in a corner leaves the middle clear: no side is taken
    if (d.side === 'left' && !corner) area[0] = cards[0][2] + GAP;
    else if (d.side === 'right' && !corner) area[2] = cards[0][0] - GAP;
    else if (d.side === 'both') { area[0] = cards[0][2] + GAP; area[2] = cards[1][0] - GAP; }
    else if (d.side === 'bottom') area[3] = cards[0][1] - GAP;
    else if (d.side === 'top') area[1] = cards[0][3] + GAP;
    // screen units: -1 to 1, up and right. The whole drone (no part) is only moved to the middle, not resized
    return { cx: (area[0] + area[2]) / W - 1, cy: 1 - (area[1] + area[3]) / H, hw: (area[2] - area[0]) / W, hh: (area[3] - area[1]) / H,
      fill: d.part ? +(d.fill || FILL) : 0, turn: +d.turn, tilt: +d.tilt, glide: 'glide' in d };
  };
  var refit = function () { fits = steps.map(function (li, i) { return fitOf(i); }); pins = []; queue(); };

  // Callouts: on wide screens a fine line runs from each caption to a small ring on its part. It leaves the caption square
  // to its edge and turns once, at 45 degrees. It is drawn out as the part comes into focus and back as it leaves; the
  // ring is fixed to a point on the part, so it stays on it while the camera moves. Not on phones, where the caption is
  // under the model. To switch them off, comment out the line marked "callouts".
  var SVG = 'http://www.w3.org/2000/svg', panel = tour.querySelector('.tour-panel'), lines = [], pins = [], drawn = -1;
  var overlay = document.createElementNS(SVG, 'svg');
  overlay.setAttribute('class', 'tour-lines');
  overlay.setAttribute('aria-hidden', 'true');
  panel.appendChild(overlay);                                             // callouts
  var line = function (i) {
    if (!lines[i]) {
      var m = lines[i] = { g: document.createElementNS(SVG, 'g') };
      [['path', 'run'], ['circle', 'from', 2.5], ['circle', 'ping', 5], ['circle', 'ring', 5], ['circle', 'dot', 1.75]].forEach(function (d) {
        var el = m[d[1]] = document.createElementNS(SVG, d[0]);
        el.setAttribute('class', d[1]);
        if (d[2]) el.setAttribute('r', d[2]); else el.setAttribute('pathLength', '1');   // so the dash is a share of the length
        m.g.appendChild(el);
      });
      overlay.appendChild(m.g);
    }
    return lines[i];
  };
  // where the line leaves a caption: the top of one at the bottom (right under the ring, so the line stands upright), or
  // else level with its title, on the side that faces the part
  var exit = function (li, card) {
    var b = layout(card);
    if (li.dataset.side === 'bottom') return { x: (b[0] + b[2]) / 2, y: b[1], up: [b[0] + 24, b[2] - 24] };
    return { x: b[0] + b[2] < panel.clientWidth ? b[2] : b[0], y: b[1] + 30 };
  };
  var callouts = function (x) {
    drawn = x;
    var k = Math.floor(x), li = steps[k], api = viewer && viewer.mvApi, used = 0;
    var a = li ? Math.min(clamp01((x - k - 0.16) / 0.2), clamp01((k + 0.84 - x) / 0.2)) : 0;
    if (a > 0 && li.dataset.part && place.wide && api && fits[k]) {
      var cards = li.dataset.side === 'both' ? [].slice.call(li.children) : [li];
      var starts = cards.map(function (card) { return exit(li, card); });
      // the canvas and the panel are the same box (css/08-tour.css), so a place in one is the same place in the other
      if (!pins[k]) pins[k] = api.pin(li.dataset.part, fits[k], starts, li.dataset.aim === 'middle');
      api.where(pins[k]).forEach(function (p, i) {
        if (!p) return;
        var s = starts[i];
        if (s.up) s.x = Math.min(s.up[1], Math.max(s.up[0], p[0]));
        var dx = p[0] - s.x, dy = p[1] - s.y, sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
        var knee = s.up ? [s.x, p[1] - sy * Math.min(Math.abs(dx), Math.max(0, Math.abs(dy) - 24))] : [p[0] - sx * Math.min(Math.abs(dy), Math.max(0, Math.abs(dx) - 24)), s.y];
        var ex = p[0] - knee[0], ey = p[1] - knee[1], len = Math.hypot(ex, ey) || 1, m = line(used++);
        if (len < 6) { knee = [s.x, s.y]; ex = dx; ey = dy; len = Math.hypot(ex, ey) || 1; }
        m.run.setAttribute('d', 'M' + s.x.toFixed(1) + ' ' + s.y.toFixed(1) + 'L' + knee[0].toFixed(1) + ' ' + knee[1].toFixed(1) +
          'L' + (p[0] - ex / len * 5).toFixed(1) + ' ' + (p[1] - ey / len * 5).toFixed(1));           // up to the ring's edge
        m.run.style.strokeDashoffset = (1 - smooth(a)).toFixed(3);
        m.from.setAttribute('cx', s.x.toFixed(1)); m.from.setAttribute('cy', s.y);
        m.from.style.opacity = clamp01(a * 5).toFixed(2);
        [m.ping, m.ring, m.dot].forEach(function (c) { c.setAttribute('cx', p[0].toFixed(1)); c.setAttribute('cy', p[1].toFixed(1)); });
        m.ring.style.opacity = m.dot.style.opacity = clamp01((a - 0.8) / 0.2).toFixed(2);
        m.g.classList.toggle('there', a === 1);                            // the ring pulses twice on arrival
        m.g.style.display = '';
      });
    }
    for (var i = used; i < lines.length; i++) { lines[i].g.style.display = 'none'; lines[i].g.classList.remove('there'); }
  };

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
    api.fit(fits[b - 1] || null, fits[b] || null);
    api.focus(part(b - 1), part(b), smooth(clamp01((x - b + HALF) / (2 * HALF))));
    callouts(x);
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
  var start = tour.querySelector('.hx-start');                           // on the first screen: into the first step
  if (start) start.addEventListener('click', function () { go(1); });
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
  addEventListener('resize', refit);
  if (document.fonts) document.fonts.ready.then(refit);                  // the text's height can change with its font
  if (viewer) viewer.addEventListener('mv-ready', function () { refit(); update(); draw(shown); });
  if (viewer) viewer.addEventListener('mv-draw', function () { callouts(drawn); });      // the camera has moved
  refit();
  update();
})();
