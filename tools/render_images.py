#!/usr/bin/env python3
"""Render the site's generated images with headless Chrome.

  site/media/raptor.webp     the drone render in the hero (from the 3D viewer, transparent background)
  site/media/og.jpg          the 1200 x 630 link preview shown when the site is shared
  site/apple-touch-icon.png  the 180 x 180 home-screen icon, from site/favicon.svg
  site/media/card-twin.webp  the twin diagram, as the picture on the home page's Twin card

Rerun it after changing the model (site/model/raptor.glb), the favicon, the twin diagram
(site/src/sections/twin.html), or the name and tagline in site/src/site.json.

  python3 tools/render_images.py [--chrome PATH] [--only hero|og|icon|twin]

Needs Google Chrome or Chromium and Pillow (pip install pillow).
"""
import argparse
import functools
import html
import http.server
import json
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

from PIL import Image

SITE = Path(__file__).resolve().parent.parent / "site"
CHROMES = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
           "/Applications/Chromium.app/Contents/MacOS/Chromium",
           "google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]


def find_chrome(given):
    for c in ([given] if given else CHROMES):
        path = c if Path(c).is_file() else shutil.which(c)
        if path:
            return path
    raise SystemExit("Chrome not found: pass --chrome /path/to/chrome")


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    handler = functools.partial(Quiet, directory=str(SITE))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def shoot(chrome, url, out, size, scale=1, transparent=False, budget=3000, webgl=False):
    args = [chrome, "--headless=new", "--hide-scrollbars", f"--window-size={size[0]},{size[1]}",
            f"--force-device-scale-factor={scale}", f"--virtual-time-budget={budget}", f"--screenshot={out}"]
    if transparent:
        args.append("--default-background-color=00000000")
    if webgl:
        args += ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    subprocess.run(args + [url], check=True, capture_output=True, timeout=180)


def temp_page(body):
    """A page inside site/ so its relative links work. The caller deletes it."""
    f = tempfile.NamedTemporaryFile("w", dir=SITE, prefix="_render-", suffix=".html", delete=False)
    f.write(body)
    f.close()
    return Path(f.name)


def render_hero(chrome, base, tmp):
    # The page drops createImageBitmap so that three.js decodes the model's textures through <img>: Chrome's virtual time
    # does not wait for an ImageBitmap, and the shot would be taken before the model is up.
    viewer = re.search(r'<div id="model-viewer".*?\n</div>\n',
                       (SITE / "src/partials/viewer.html").read_text(), re.S).group(0)
    page = temp_page(f"""<!DOCTYPE html><html data-theme="dark"><head><meta charset="utf-8">
<link rel="stylesheet" href="style.css"><style>html,body{{background:transparent!important;margin:0}} .mv{{margin:0}}
.mv-ui,.mv-labels,.mv-tip,.mv-status,.mv-poster{{display:none!important}}
.mv-stage{{width:100vw;height:100vh;aspect-ratio:auto;border:0;border-radius:0;background:transparent!important}}</style>
</head><body>{viewer}<script>window.createImageBitmap = undefined</script><script type="importmap">{{"imports":{{"three":"./vendor/three.module.min.js"}}}}</script>
<script type="module" src="viewer.js"></script></body></html>""")
    try:
        shot = tmp / "hero.png"
        shoot(chrome, f"{base}/{page.name}?spin=0&labels=0&view=iso", shot, (1200, 800), scale=2,
              transparent=True, budget=30000, webgl=True)
    finally:
        page.unlink()
    im = Image.open(shot).convert("RGBA")
    box = im.split()[3].point(lambda v: 255 if v > 8 else 0).getbbox()
    if not box:
        raise SystemExit("hero render came out empty: the 3D viewer did not draw (WebGL?)")
    pad = 20
    im = im.crop((box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad))
    im = im.resize((1100, round(im.height * 1100 / im.width)), Image.LANCZOS)
    im.save(SITE / "media/raptor.webp", "WEBP", quality=82, method=6)
    print("wrote site/media/raptor.webp", im.size)


def render_og(chrome, base, tmp):
    v = json.loads((SITE / "src/site.json").read_text())["vars"]
    host = re.sub(r"^https?://|/$", "", v["url"])
    page = temp_page(f"""<!DOCTYPE html><html data-theme="dark"><head><meta charset="utf-8">
<link rel="stylesheet" href="style.css"><style>
html,body{{margin:0;width:1200px;height:630px;overflow:hidden}}
body{{background:radial-gradient(90% 120% at 78% 45%,#134e4a 0%,#0c0c0d 62%);display:grid;
grid-template-columns:520px 1fr;align-items:center;padding-left:72px;box-sizing:border-box}}
h1{{font-size:76px;letter-spacing:.03em;font-weight:800;line-height:1.05}}
.expand{{margin-top:18px;font-size:17px;line-height:1.5}}
.lede{{margin-top:22px;font-size:22px;line-height:1.45;color:#a1a1aa}}
.url{{margin-top:34px;font:600 18px var(--mono);color:#2dd4bf}}
img{{width:640px;margin-left:-10px}}</style></head><body><div>
<h1>{v["name"]}</h1><p class="expand">Real-time Autonomous Patrol for Tactical Operation &amp; Reconnaissance</p>
<p class="lede">{v["tagline"]}</p><p class="url">{html.escape(host)}</p></div>
<img src="media/raptor.webp" alt=""></body></html>""")
    try:
        shot = tmp / "og.png"
        shoot(chrome, f"{base}/{page.name}", shot, (1200, 630))
    finally:
        page.unlink()
    Image.open(shot).convert("RGB").save(SITE / "media/og.jpg", quality=86, optimize=True, progressive=True)
    print("wrote site/media/og.jpg")


def render_icon(chrome, base, tmp):
    # Square corners: iOS rounds home-screen icons itself.
    svg = (SITE / "favicon.svg").read_text().replace(' rx="7"', "")
    page = temp_page(f'<!DOCTYPE html><html><body style="margin:0">'
                     f'<div style="width:180px;height:180px">{svg.replace("<svg ", "<svg width=180 height=180 ", 1)}</div>'
                     f'</body></html>')
    try:
        shot = tmp / "icon.png"
        shoot(chrome, f"{base}/{page.name}", shot, (180, 180))
    finally:
        page.unlink()
    Image.open(shot).convert("RGB").save(SITE / "apple-touch-icon.png", optimize=True)
    print("wrote site/apple-touch-icon.png")


def render_twin(chrome, base, tmp):
    arch = re.search(r'<div class="arch">.*?\n    </div>\n(?=    <p)', (SITE / "src/sections/twin.html").read_text(), re.S).group(0)
    page = temp_page(f"""<!DOCTYPE html><html data-theme="dark"><head><meta charset="utf-8">
<link rel="stylesheet" href="style.css"><style>body{{margin:0;padding:28px 32px}} .arch{{margin:0}}</style>
</head><body>{arch}</body></html>""")
    try:
        shot = tmp / "twin.png"
        shoot(chrome, f"{base}/{page.name}", shot, (960, 600), scale=1)
    finally:
        page.unlink()
    Image.open(shot).convert("RGB").save(SITE / "media/card-twin.webp", "WEBP", quality=80, method=6)
    print("wrote site/media/card-twin.webp")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--chrome")
    ap.add_argument("--only", choices=["hero", "og", "icon", "twin"])
    a = ap.parse_args()
    chrome = find_chrome(a.chrome)
    server = serve()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            # The link preview shows the hero render, so the hero goes first.
            for name, fn in [("hero", render_hero), ("og", render_og), ("icon", render_icon), ("twin", render_twin)]:
                if a.only in (None, name):
                    fn(chrome, base, tmp)
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
