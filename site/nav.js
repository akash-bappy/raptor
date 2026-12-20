// Navigation page: the section bar, the sensor test flight, the lap-by-lap dials (read from the table beside them) and the
// switch that stops what moves on its own. Without JavaScript the lists and tables say the same things.
(function () {
  var main = document.getElementById('top');
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var paused = false;

  var motion = document.getElementById('motion-btn');
  if (motion && !still) {
    motion.hidden = false;
    motion.addEventListener('click', function () {
      paused = !paused;
      main.classList.toggle('still', paused);
      motion.textContent = paused ? 'Play motion' : 'Pause motion';
      document.dispatchEvent(new CustomEvent('motionchange'));       // site.js holds the videos while .still is set
    });
  }

  // The section bar sits under the header, whose height changes with the width, and marks the section being read.
  var toc = document.getElementById('toc');
  if (toc) {
    var bar = document.querySelector('.top');
    var links = [].slice.call(toc.querySelectorAll('a')), strip = toc.firstElementChild, current = null, queued = false;
    var mark = function () {
      queued = false;
      var line = bar.offsetHeight + toc.offsetHeight + 40, on = links[0];
      links.forEach(function (a) {
        var s = document.getElementById(a.hash.slice(1));
        if (s && s.getBoundingClientRect().top <= line) on = a;
      });
      if (on === current) return;
      if (current) current.removeAttribute('aria-current');
      current = on;
      on.setAttribute('aria-current', 'true');
      strip.scrollLeft = on.offsetLeft - strip.clientWidth / 2 + on.offsetWidth / 2;      // keeps it in view on a phone
    };
    var place = function () {
      main.style.setProperty('--bar', bar.offsetHeight + 'px');
      document.documentElement.style.scrollPaddingTop = bar.offsetHeight + toc.offsetHeight + 8 + 'px';   // jumps land below both bars
      mark();
    };
    addEventListener('resize', place);
    addEventListener('scroll', function () { if (!queued) { queued = true; requestAnimationFrame(mark); } }, { passive: true });
    place();
  }

  // Paper cannot be clicked, so the folded panels open for printing and fold again afterwards.
  var opened = [];
  addEventListener('beforeprint', function () {
    opened = [].slice.call(document.querySelectorAll('details.more:not([open])'));
    opened.forEach(function (d) { d.open = true; });
  });
  addEventListener('afterprint', function () { opened.forEach(function (d) { d.open = false; }); });

  // The sensor test flight: each step poses the drone in the top view. It plays while on screen until a step is picked.
  var setup = document.getElementById('setup');
  if (setup) {
    var pos = setup.querySelector('.pos'), att = setup.querySelector('.att');
    //            where          yaw  size
    var poses = [[170, 170, 0, 0.8], [170, 170, 0, 1.15], [170, 170, 720, 1.15], [170, 170, 720, 1.55], [70, 170, 720, 1.15], [170, 170, 720, 0.8]];
    var step = 0, running = !still, visible = false;
    var steps = [].map.call(setup.querySelectorAll('.steps li'), function (li, i) {
      var b = document.createElement('button');
      b.type = 'button';
      while (li.firstChild) b.appendChild(li.firstChild);
      li.className = 'js';
      li.appendChild(b);
      b.addEventListener('click', function () { running = false; pose(i); });
      return b;
    });
    var pose = function (i) {
      step = i;
      var p = poses[i];
      if (pos.classList.contains('fly')) {          // leaves the square from wherever it has got to
        pos.style.transform = getComputedStyle(pos).transform;
        pos.style.transition = 'none';
        pos.classList.remove('fly');
        void pos.getBoundingClientRect();
        pos.style.transition = '';
      }
      if (i === 4 && !still) pos.classList.add('fly');
      pos.style.transform = 'translate(' + p[0] + 'px,' + p[1] + 'px)';
      att.style.transform = 'rotate(' + p[2] + 'deg) scale(' + p[3] + ')';
      steps.forEach(function (b, n) { b.setAttribute('aria-pressed', n === i); });
    };
    pose(0);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (e) { visible = e[e.length - 1].isIntersecting; }, { threshold: 0.4 }).observe(setup);
    }
    if (!still) setInterval(function () { if (running && visible && !paused) pose((step + 1) % poses.length); }, 2800);
  }

  var box = document.getElementById('laps');
  if (!box) return;
  var rows = [].slice.call(box.querySelectorAll('tbody tr'));
  var ui = box.querySelector('.lap-ui'), btns = ui.querySelector('.lap-btns'), dist = ui.querySelector('.lap-dist'), say = ui.querySelector('[role="status"]');
  var far = Math.max.apply(null, rows.map(function (r) { return +r.dataset.zed; }));

  // Heading errors run on past 180 degrees, so each needle keeps turning the way it was going.
  function unwrap(key) {
    var last = 0;
    return rows.map(function (r) {
      var d = +r.dataset[key] - last;
      last += d - 360 * Math.round(d / 360);
      return last;
    });
  }
  var cols = ['ekf', 'zed'].map(function (k) {
    var el = ui.querySelector('.lap-col.' + k);
    return { key: k, angles: unwrap(k + 'yaw'), needle: el.querySelector('.needle'), yaw: el.querySelector('.yaw'),
      bar: el.querySelector('.bar i'), pos: el.querySelector('.pos') };
  });

  var at = 0, auto = !still, seen = false;
  function show(i) {
    at = i;
    var d = rows[i].dataset;
    dist.textContent = 'End of lap ' + (i + 1) + ' · ' + d.dist + '\u00a0m flown';
    cols.forEach(function (c) {
      c.needle.style.transform = 'rotate(' + c.angles[i] + 'deg)';
      c.yaw.textContent = 'heading ' + Math.abs(+d[c.key + 'yaw']) + '° off';
      c.bar.style.transform = 'scaleX(' + (+d[c.key] / far) + ')';
      c.pos.textContent = (+d[c.key]).toFixed(2) + '\u00a0m';
    });
    rows.forEach(function (r, n) { r.classList.toggle('on', n === i); });
    [].forEach.call(btns.children, function (b, n) { b.setAttribute('aria-pressed', n === i); });
  }
  rows.forEach(function (r, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Lap ' + (i + 1);
    b.addEventListener('click', function () {                                  // a picked lap stays, and is read out
      var d = r.dataset;
      auto = false;
      show(i);
      say.textContent = 'Lap ' + (i + 1) + ', ' + d.dist + ' metres flown. EKF2 off by ' + d.ekf + ' metres and ' +
        Math.abs(+d.ekfyaw) + ' degrees. Raw ZED off by ' + d.zed + ' metres and ' + Math.abs(+d.zedyaw) + ' degrees.';
    });
    btns.appendChild(b);
  });
  ui.hidden = false;
  show(0);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (e) { seen = e[e.length - 1].isIntersecting; }, { threshold: 0.3 }).observe(ui);
  }
  if (!still) setInterval(function () { if (auto && seen && !paused) show((at + 1) % rows.length); }, 2200);
})();
