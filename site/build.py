"""Build the Pages artifact from reviewed public assets. Never serve the checkout."""
import json
import re
import shutil
import sys
from html import escape
from html.parser import HTMLParser
from pathlib import Path

from handbook import REPO, articles

SITE = Path(__file__).resolve().parent
ROOT = SITE.parent
URL = "https://suifei.github.io/dsh-ai-team/"
VERSION = json.loads((ROOT / "package.json").read_bytes())["version"]
SHOTS = json.loads((SITE / "screens.json").read_bytes())
PAGES = articles(ROOT, VERSION)
TITLES = {key: title for key, title, _ in PAGES}
NPM = "https://www.npmjs.com/package/@beblank/dsh-ai-team-english"
ARROW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>'
STAR = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 3 6.4 7 1-5 5 1.2 7L12 18l-6.2 3.4 1.2-7-5-5 7-1Z"/></svg>'
LOGO = (ROOT / "icon.svg").read_text(encoding="utf8").replace('role="img" aria-label="Wenyuan Pavilion"', 'aria-hidden="true"')


def layout(slug, title, content, kind):
    links = [("index", "Home"), ("gallery", "Gallery"), ("start", "Guide"), ("changes", "Changelog")]
    current = "start" if kind == "docs" and slug != "changes" else slug
    nav = "".join('<a href="{}.html"{}>{}</a>'.format(key, ' aria-current="page"' if key == current else '', text)
                  for key, text in links)
    brand = f'<a class="brand" href="index.html">{LOGO}Wenyuan Pavilion</a>'
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{escape(title)} · Wenyuan Pavilion</title>
<meta name="description" content="Wenyuan Pavilion is the AI team workbench for DeepSeek Harness. Hand a task to the team in one sentence, then follow assignments, deliveries, and independent review on the workflow canvas.">
<meta name="theme-color" content="#08182b">
<link rel="canonical" href="{URL}{slug+'.html' if slug!='index' else ''}">
<meta property="og:title" content="Wenyuan Pavilion · {escape(title)}">
<meta property="og:image" content="{URL}pavilion.webp">
<link rel="icon" href="icon.svg">
<link rel="stylesheet" href="style.css">
<script defer src="site.js"></script>
</head>
<body class="{kind}">
<a class="skip" href="#main">Skip to content</a>
<header class="mast"><div class="wrap">
{brand}
<nav id="top" aria-label="Main navigation">{nav}</nav>
<a class="star" href="{REPO}" title="Open the GitHub repository and star Wenyuan Pavilion to show your support">{STAR} GitHub Star</a>
<button class="menu" type="button" aria-expanded="false" aria-controls="top" aria-label="Navigation menu"><span></span><span></span></button>
</div></header>
<main id="main">{content}</main>
{'' if kind=='gallery' else f'<footer><div class="wrap">{brand}<span>v{VERSION} &nbsp; · &nbsp; MIT</span><a href="{REPO}">GitHub</a><a href="{NPM}">npm</a><a href="{REPO}/issues">Report an issue</a></div></footer>'}
</body></html>'''


def home():
    tabs = [(10, "Project overview"), (13, "Workflow canvas"), (4, "Parallel review"), (5, "Main conversation"), (25, "Member conversation"), (26, "Member profile")]
    demo = "".join(f'<button type="button" data-demo="{i}" aria-pressed="{str(i==10).lower()}">{label}</button>'
                   for i, label in tabs)
    intro = [
        ("dispatch", "State the goal", "Start with one sentence and add acceptance criteria. Paste or drag screenshots and files straight into the composer."),
        ("workflow", "Hand it to the team", "The lead splits the work, and independent steps run in parallel. Follow the connections on the canvas to find what is still waiting."),
        ("reviews", "Check the results", "Open each task's original instruction, deliverable, and review verdict. Discussions and replays render Markdown, making itemized results and code easier to read."),
    ]
    steps = "".join(f'<a href="{slug}.html"><small>0{i}</small><h3>{title}{ARROW}</h3><p>{body}</p></a>'
                    for i, (slug, title, body) in enumerate(intro, 1))
    return f'''
<section class="hero">
  <img class="painting" src="pavilion.webp" alt="" fetchpriority="high" width="1942" height="809">
  <div class="wrap"><div class="intro">
    <a class="version" href="changes.html"><span>v{VERSION}</span>DeepSeek Harness plugin {ARROW}</a>
    <h1>One sentence to<br><em>mobilize an AI team.</em></h1>
    <p>Multiple agents work in parallel and review independently.<br class="wide">Track progress, talk to members, and check deliveries in one workspace.</p>
    <div class="ctas"><a class="gold" href="start.html">Get started {ARROW}</a><a class="outline" href="gallery.html#5">Browse the gallery</a></div>
  </div></div>
</section>
<section id="preview" class="wrap preview">
  <div class="caption"><h2>Workspace at a glance</h2><a class="more" href="gallery.html#1">All {len(SHOTS)} screenshots {ARROW}</a></div>
  <div role="group" aria-label="Choose a preview" class="tabs">{demo}</div>
  <a class="screen" href="gallery.html#10"><img src="screens/overview.png" width="1366" height="900" alt="Project overview"></a>
  <div class="demo-note"><p aria-live="polite">{SHOTS[9][3]}</p><span>Sanitized demo data</span></div>
</section>
<section class="wrap steps"><h2>From dispatch to acceptance</h2><div>{steps}</div></section>
<section class="closing"><div class="wrap"><div><h2>Hand your first task to Wenyuan Pavilion</h2><p>Open source · MIT license · Available for DSH desktop and web</p></div>
<div class="ctas"><a class="gold" href="start.html">Installation guide {ARROW}</a><a class="outline" href="{REPO}">{STAR} Star on GitHub</a></div></div></section>'''


def gallery():
    items, previous = [], ""
    for n, (group, title, image, caption, doc) in enumerate(SHOTS, 1):
        if group != previous:
            items.append(f'<h2>{group}</h2>')
            previous = group
        items.append(f'<a href="#{n}" data-shot="{n}"><small>{n:02d}</small>{escape(title)}</a>')
    return f'''
<nav class="side" aria-label="Screenshot index"><div class="index-title">UI tour <small>{len(SHOTS)}</small></div>{"".join(items)}</nav>
<section class="viewer">
  <div class="tools">
    <h1 aria-live="polite">UI tour</h1><span id="count"></span>
    <button id="zoom" type="button" aria-pressed="false">Original size</button>
    <button id="prev" type="button" title="Previous (←)" aria-label="Previous">{ARROW}</button>
    <button id="next" type="button" title="Next (→)" aria-label="Next">{ARROW}</button>
  </div>
  <figure tabindex="0" aria-label="Click the image to view it at full size. Use the left and right arrow keys to switch screenshots."><img id="picture" alt="UI screenshot"></figure>
  <div class="description"><div><small id="source"></small><p id="note"></p></div><a class="more" id="manual" href="start.html">Related guide {ARROW}</a></div>
</section>
<noscript><a href="{REPO}/tree/v{VERSION}/site/screens">View all images on GitHub</a></noscript>'''


def handbook(key, title, html):
    index = list(TITLES).index(key)
    links = []
    for i, (slug, label) in enumerate(TITLES.items()):
        heading = {0: "Getting started and dispatch", 4: "Workspace", 7: "Teams and automation", 10: "Support"}.get(i)
        if heading:
            links.append(f"<h2>{heading}</h2>")
        active = ' aria-current="page"' if key == slug else ''
        links.append(f'<a href="{slug}.html"{active}>{escape(label)}</a>')
    toc = []
    def heading_link(match):
        name = re.sub(r'<[^>]+>', '', match[1])
        anchor = "part-" + str(len(toc)+1)
        toc.append(f'<a href="#{anchor}">{name}</a>')
        return f'<h2 id="{anchor}">{match[1]}</h2>'
    html = re.sub(r'<h2>(.*?)</h2>', heading_link, html)
    following, label, _ = PAGES[(index+1) % len(PAGES)]
    return f'''
<div class="wrap reader">
<button id="sections" aria-controls="contents" aria-expanded="false">Chapters {ARROW}</button>
<nav id="contents" class="side" aria-label="Guide">
  <div class="index-title">Guide <small>v{VERSION}</small></div>
  <input id="filter" type="search" aria-label="Find a chapter" placeholder="Find a chapter" autocomplete="off">
  {"".join(links)}
  <p hidden id="no-result">No matching chapters</p>
</nav>
<article><div class="eyebrow">Wenyuan Pavilion &nbsp; / &nbsp; Guide</div>
<h1>{escape(title)}</h1>{html}
<a class="following" href="{following}.html">Continue reading {label}{ARROW}</a></article>
<nav class="toc" aria-label="On this page"><b>On this page</b>{"".join(toc)}</nav>
</div>'''


class References(HTMLParser):
    def __init__(self, out):
        super().__init__()
        self.out = out

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in ("src", "href") and not value.startswith(("https://", "#")):
                target = self.out / value.partition("#")[0]
                if not target.is_file() or not target.resolve().is_relative_to(self.out):
                    raise ValueError(f"Invalid in-site reference {value}")


def build(out):
    out = out.resolve()
    out.mkdir(exist_ok=True, parents=True)
    if any(out.iterdir()):
        raise ValueError("Use an empty directory to keep unrelated files out of the site")
    (out / "screens").mkdir()
    for src in [SITE / "style.css", SITE / "site.js", SITE / "pavilion.webp", ROOT / "icon.svg"]:
        shutil.copyfile(src, out / src.name)
    for _, _, name, _, doc in SHOTS:
        if not re.fullmatch("[a-z-]+", name) or doc not in TITLES:
            raise ValueError(name)
        image = SITE / "screens" / (name+".png")
        if image.is_symlink():
            raise ValueError(image)
        shutil.copyfile(image, out / "screens" / image.name)
    assets = json.dumps(SHOTS, ensure_ascii=False).replace("<", r"\u003c")
    def page(slug, title, content, kind):
        if kind != "docs":
            content += f'<script type="application/json" id="shots">{assets}</script>'
        text = layout(slug, title, content, kind)
        (out / (slug+".html")).write_text(text, encoding="utf8")
    page("index", "The AI team workbench for DeepSeek Harness", home(), "home")
    page("gallery", "UI tour", gallery(), "gallery")
    for slug, title, html in PAGES:
        page(slug, title, handbook(slug, title, html), "docs")
    for path in out.glob("*.html"):
        parser = References(out)
        parser.feed(path.read_text(encoding="utf8"))
        parser.close()
    print(f"{out} · {len(PAGES)} chapters · {len(SHOTS)} screenshots · v{VERSION}")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
