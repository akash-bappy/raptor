// Site-wide behaviour: forwarding old one-page links, the light/dark switch, and videos that play
// only while they are on screen.

// The site used to be one page. Links into it (…/raptor/#model) go to the page the section moved to.
(function () {
  var moved = { mission: 'mission.html', airframe: 'airframe.html', model: 'airframe.html#model',
    'gps-denied': 'navigation.html', twin: 'twin.html', projects: 'projects.html',
    status: 'status.html', docs: 'status.html#docs' };
  var page = location.pathname.split('/').pop(), to = moved[location.hash.slice(1)];
  if ((page === '' || page === 'index.html') && to) location.replace(to);
})();

(function () {
  var root = document.documentElement;
  var dark = matchMedia('(prefers-color-scheme: dark)');
  var btn = document.getElementById('theme-btn');

  // The theme follows the system until the visitor picks one; the pick is kept in localStorage
  // and applied by the inline script in <head> before the page paints.
  function current() { return root.dataset.theme || (dark.matches ? 'dark' : 'light'); }
  function label() {
    var text = 'Switch to ' + (current() === 'dark' ? 'light' : 'dark') + ' theme';
    btn.setAttribute('aria-label', text);
    btn.title = text;
    var bg = getComputedStyle(root).getPropertyValue('--bg').trim();   // the browser's own bar follows a picked theme too
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.content = bg; });
  }
  if (btn) {
    btn.hidden = false;
    label();
    btn.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      try { localStorage.setItem('theme', next); } catch (e) {}
      label();
    });
    if (dark.addEventListener) dark.addEventListener('change', label);
  }

  // <video data-autoplay> plays muted while at least a third of it is on screen and pauses when it leaves.
  // A visitor who asks for reduced motion gets the poster and the controls instead. A video the visitor
  // paused stays paused.
  var videos = document.querySelectorAll('video[data-autoplay]');
  if (!videos.length || !('IntersectionObserver' in window) ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  function autoPause(v) {
    if (v.paused) return;
    v.dataset.autoPaused = '1';
    v.pause();
  }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var v = e.target;
      if (!e.isIntersecting) autoPause(v);
      else if (!v.dataset.userPaused && !v.closest('.still')) {
        var p = v.play();
        if (p && p.catch) p.catch(function () {});
      }
    });
  }, { threshold: 0.35 });
  // A page's "Pause motion" switch sets .still around its videos and sends motionchange.
  document.addEventListener('motionchange', function () {
    videos.forEach(function (v) {
      if (v.closest('.still')) autoPause(v);
      else { io.unobserve(v); io.observe(v); }        // observing again reports whether it is on screen now
    });
  });
  videos.forEach(function (v) {
    v.muted = true;
    v.addEventListener('pause', function () {
      if (v.dataset.autoPaused) delete v.dataset.autoPaused;
      else v.dataset.userPaused = '1';
    });
    v.addEventListener('play', function () { delete v.dataset.userPaused; });
    io.observe(v);
  });
})();

// Home page: the hero title is the name, so at the top the header shows only the logo's mark, the drone. When the title
// has scrolled away the drone flies out and the letters snap in behind it (all CSS: see .lg-* in 02-base.css);
// scrolling back reverses it. data-fly says which way for the length of the flight.
(function () {
  var bar = document.querySelector('.top'), title = document.querySelector('.hx-title'), timer = 0;
  if (!bar || !title || !('IntersectionObserver' in window)) return bar && bar.classList.remove('hero-top');
  var root = bar, h = bar.offsetHeight || 56;     // the state lives on the header, so changing it restyles only the logo
  new IntersectionObserver(function (entries) {
    var e = entries[entries.length - 1];
    var top = e.isIntersecting || e.boundingClientRect.top >= 0;
    if (top === root.classList.contains('hero-top')) return;
    root.classList.toggle('hero-top', top);
    root.dataset.fly = top ? 'back' : 'out';
    clearTimeout(timer);
    timer = setTimeout(function () { delete root.dataset.fly; }, 1300);
  }, { rootMargin: '-' + h + 'px 0px 0px 0px' }).observe(title);
})();
