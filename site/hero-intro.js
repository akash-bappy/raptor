// ---- hero intro ---------------------------------------------------------------------------------
// 1. The words of the full form fade in one after another, in their two rows under the name.
// 2. Their first letters light up and a copy of each rises out of its word into its place in RAPTOR, growing on the
//    way. The copy is set in the title's own font and lands exactly on the title's letter, which then takes over, so
//    the landing has no seam; it starts as small as the initial, over it, as the initial dims.
//    While they fly, "Project" fades in above the name, its letters closing up.
// 3. As the last letter lands the title glitches once and the headline, text and buttons rise in. Then each letter
//    of the name and its initial in the full form glow together, one pair after another, and fade back together.
//    The sweep and the glitch then loop; the sweep also restarts at once when the pointer moves over the name.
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
  var sweeping = false, again = 0, still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function sweep() {
    if (sweeping) return;
    clearTimeout(again);
    sweeping = true;
    letters.forEach(function (l, i) {
      at(function () { l.classList.add('lit'); initials[i].classList.add('lit'); }, i * 220);
      at(function () { l.classList.remove('lit'); initials[i].classList.remove('lit'); }, i * 220 + 520);
    });
    at(function () {
      sweeping = false;
      if (!still) again = setTimeout(sweep, 1800);                // loop, with a pause between sweeps
    }, letters.length * 220 + 1400);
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
    head.querySelector('.hx-title').addEventListener('pointerenter', sweep);
  }
})();
