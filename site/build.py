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
NPM = "https://www.npmjs.com/package/@suifei/dsh-ai-team"
ARROW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>'
STAR = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 3 6.4 7 1-5 5 1.2 7L12 18l-6.2 3.4 1.2-7-5-5 7-1Z"/></svg>'
LOGO = (ROOT / "icon.svg").read_text(encoding="utf8").replace('role="img" aria-label="文渊阁"', 'aria-hidden="true"')


def layout(slug, title, content, kind):
    links = [("index", "首页"), ("gallery", "界面导览"), ("start", "使用手册"), ("changes", "更新记录")]
    current = "start" if kind == "docs" and slug != "changes" else slug
    nav = "".join('<a href="{}.html"{}>{}</a>'.format(key, ' aria-current="page"' if key == current else '', text)
                  for key, text in links)
    brand = f'<a class="brand" href="index.html">{LOGO}文渊阁</a>'
    return f'''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{escape(title)} · 文渊阁</title>
<meta name="description" content="文渊阁是 DeepSeek Harness 的 AI 团队工作台。用一句话交办任务，在工作流画布里跟进分工、交付和独立验收。">
<meta name="theme-color" content="#08182b">
<link rel="canonical" href="{URL}{slug+'.html' if slug!='index' else ''}">
<meta property="og:title" content="文渊阁 · {escape(title)}">
<meta property="og:image" content="{URL}pavilion.webp">
<link rel="icon" href="icon.svg">
<link rel="stylesheet" href="style.css">
<script defer src="site.js"></script>
</head>
<body class="{kind}">
<a class="skip" href="#main">跳到正文</a>
<header class="mast"><div class="wrap">
{brand}
<nav id="top" aria-label="主导航">{nav}</nav>
<a class="star" href="{REPO}" title="前往 GitHub 仓库，点击 Star 支持文渊阁">{STAR} GitHub Star</a>
<button class="menu" type="button" aria-expanded="false" aria-controls="top" aria-label="导航菜单"><span></span><span></span></button>
</div></header>
<main id="main">{content}</main>
{'' if kind=='gallery' else f'<footer><div class="wrap">{brand}<span>v{VERSION} &nbsp; · &nbsp; MIT</span><a href="{REPO}">GitHub</a><a href="{NPM}">npm</a><a href="{REPO}/issues">反馈问题</a></div></footer>'}
</body></html>'''


def home():
    tabs = [(10, "项目总览"), (13, "工作流画布"), (4, "并行验收"), (5, "主对话"), (25, "成员对话"), (26, "成员资料")]
    demo = "".join(f'<button type="button" data-demo="{i}" aria-pressed="{str(i==10).lower()}">{label}</button>'
                   for i, label in tabs)
    intro = [
        ("dispatch", "说清目标", "从一句话开始，补上验收要求。截图和文件可以直接拖进输入框。"),
        ("workflow", "交给团队", "主理人拆分任务，独立的步骤同时推进。沿着画布上的连线，找到还在等待的环节。"),
        ("reviews", "核对结果", "按任务查看原始指令、实物和验收结论。讨论和回放支持 Markdown，便于阅读分项结果和代码。"),
    ]
    steps = "".join(f'<a href="{slug}.html"><small>0{i}</small><h3>{title}{ARROW}</h3><p>{body}</p></a>'
                    for i, (slug, title, body) in enumerate(intro, 1))
    return f'''
<section class="hero">
  <img class="painting" src="pavilion.webp" alt="" fetchpriority="high" width="1942" height="809">
  <div class="wrap"><div class="intro">
    <a class="version" href="changes.html"><span>v{VERSION}</span>DeepSeek Harness 插件 {ARROW}</a>
    <h1>一句话，调动<br><em>一支 AI 团队。</em></h1>
    <p>多位 Agent 并行执行、独立验收。<br class="wide">在同一个工作区看进度、与成员对话、核对交付。</p>
    <div class="ctas"><a class="gold" href="start.html">快速开始 {ARROW}</a><a class="outline" href="gallery.html#5">浏览界面</a></div>
  </div></div>
</section>
<section id="preview" class="wrap preview">
  <div class="caption"><h2>工作区一览</h2><a class="more" href="gallery.html#1">全部 {len(SHOTS)} 张截图 {ARROW}</a></div>
  <div role="group" aria-label="选择预览" class="tabs">{demo}</div>
  <a class="screen" href="gallery.html#10"><img src="screens/overview.png" width="1366" height="900" alt="项目总览"></a>
  <div class="demo-note"><p aria-live="polite">{SHOTS[9][3]}</p><span>脱敏演示数据</span></div>
</section>
<section class="wrap steps"><h2>从交办到验收</h2><div>{steps}</div></section>
<section class="closing"><div class="wrap"><div><h2>把第一件事交给文渊阁</h2><p>开源 · MIT 许可 · 适用于 DSH 桌面版和浏览器版</p></div>
<div class="ctas"><a class="gold" href="start.html">安装指南 {ARROW}</a><a class="outline" href="{REPO}">{STAR} 去 GitHub 点 Star</a></div></div></section>'''


def gallery():
    items, previous = [], ""
    for n, (group, title, image, caption, doc) in enumerate(SHOTS, 1):
        if group != previous:
            items.append(f'<h2>{group}</h2>')
            previous = group
        items.append(f'<a href="#{n}" data-shot="{n}"><small>{n:02d}</small>{escape(title)}</a>')
    return f'''
<nav class="side" aria-label="截图索引"><div class="index-title">界面导览 <small>{len(SHOTS)}</small></div>{"".join(items)}</nav>
<section class="viewer">
  <div class="tools">
    <h1 aria-live="polite">界面导览</h1><span id="count"></span>
    <button id="zoom" type="button" aria-pressed="false">原图</button>
    <button id="prev" type="button" title="上一张（←）" aria-label="上一张">{ARROW}</button>
    <button id="next" type="button" title="下一张（→）" aria-label="下一张">{ARROW}</button>
  </div>
  <figure tabindex="0" aria-label="点击图片查看原图，左右方向键换图"><img id="picture" alt="界面截图"></figure>
  <div class="description"><div><small id="source"></small><p id="note"></p></div><a class="more" id="manual" href="start.html">相关手册 {ARROW}</a></div>
</section>
<noscript><a href="{REPO}/tree/v{VERSION}/site/screens">在 GitHub 查看所有图片</a></noscript>'''


def handbook(key, title, html):
    index = list(TITLES).index(key)
    links = []
    for i, (slug, label) in enumerate(TITLES.items()):
        heading = {0: "上手与交办", 4: "工作台", 7: "团队与自动化", 10: "支持"}.get(i)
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
<button id="sections" aria-controls="contents" aria-expanded="false">章节目录 {ARROW}</button>
<nav id="contents" class="side" aria-label="使用手册">
  <div class="index-title">使用手册 <small>v{VERSION}</small></div>
  <input id="filter" type="search" aria-label="查找章节" placeholder="查找章节" autocomplete="off">
  {"".join(links)}
  <p hidden id="no-result">没有匹配的章节</p>
</nav>
<article><div class="eyebrow">文渊阁 &nbsp; / &nbsp; 使用手册</div>
<h1>{escape(title)}</h1>{html}
<a class="following" href="{following}.html">继续阅读　{label}{ARROW}</a></article>
<nav class="toc" aria-label="本页目录"><b>本页内容</b>{"".join(toc)}</nav>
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
                    raise ValueError(f"站内引用无效 {value}")


def build(out):
    out = out.resolve()
    out.mkdir(exist_ok=True, parents=True)
    if any(out.iterdir()):
        raise ValueError("请使用空目录，防止无关文件进入站点")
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
    page("index", "DeepSeek Harness 的 AI 团队工作台", home(), "home")
    page("gallery", "界面导览", gallery(), "gallery")
    for slug, title, html in PAGES:
        page(slug, title, handbook(slug, title, html), "docs")
    for path in out.glob("*.html"):
        parser = References(out)
        parser.feed(path.read_text(encoding="utf8"))
        parser.close()
    print(f"{out} · {len(PAGES)} 章 · {len(SHOTS)} 张截图 · v{VERSION}")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
