"""Assemble the public guide for the current version by topic. Used only when building the static site."""

import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

from markdown_it import MarkdownIt


REPO = "https://github.com/suifei/dsh-ai-team"
MD = MarkdownIt("commonmark", {"html": False}).enable("table")


def _sections(path, level=None):
    """Extract text using Markdown heading boundaries so that # inside code samples is not mistaken for a section."""
    source = path.read_text(encoding="utf-8-sig")
    lines = source.splitlines()
    tokens = MD.parse(source)
    headings = [(t.map, tokens[i + 1].content) for i, t in enumerate(tokens)
                if t.type == "heading_open" and (level is None or t.tag == level)]
    for i, ((_, start), title) in enumerate(headings):
        end = headings[i + 1][0][0] if i + 1 < len(headings) else len(lines)
        yield title, "\n".join(lines[start:end]).strip()


def _part(text, start, before=None):
    """Select consecutive body text by the opening sentence of each paragraph. Point out locations that need manual review when the document structure changes."""
    paragraphs = text.split("\n\n")

    def locate(prefix):
        for index, p in enumerate(paragraphs):
            if p.startswith(prefix):
                return index
        raise ValueError(f"Section not found in guide {prefix!r}")

    first = locate(start)
    end = locate(before) if before else first + 1
    if first >= end:
        raise ValueError(f"Guide paragraph order changed {start!r} → {before!r}")
    return "\n\n".join(paragraphs[first:end])


def _render(text, root, version):
    # The site does not copy the repository directory and does not load external images in Markdown. Only site pages and this repository are allowed.
    tokens = MD.parse(text)
    for token in tokens:
        for node in token.children or []:
            if node.type == "image":
                raise ValueError("Guide screenshots should link to the sanitized gallery")
            if node.type != "link_open":
                continue
            href = node.attrGet("href")
            if href.startswith("./"):
                link = urlsplit(href)
                relative = unquote(link.path[2:])
                path = (root / relative).resolve()
                if (link.query or not path.is_relative_to(root) or not path.is_file()
                        or not re.fullmatch(r"README\.md|GUIDE\.md|CHANGELOG\.md|client\.js|lib/[\w/-]+\.js", relative)):
                    raise ValueError(f"Guide source file link is invalid {href}")
                node.attrSet("href", f"{REPO}/blob/v{version}/{href[2:]}")
            elif not (re.fullmatch(r"[a-z][a-z-]*\.html(?:#\d+)?", href)
                      or href.startswith(REPO + "/")):
                raise ValueError(f"Please review the external guide link {href}")
    html = MD.renderer.render(tokens, MD.options, {})
    return (html.replace("<table>", '<div class="table-scroll" tabindex="0"><table>')
            .replace("</table>", "</table></div>"))


def articles(root: Path, version: str) -> list[tuple[str, str, str]]:
    """Return (slug, page title, HTML body) in reading order. The page template owns the h1."""
    root = root.resolve()
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Use a release version number")
    readme = dict(_sections(root / "README.md"))
    guide = dict(_sections(root / "GUIDE.md"))
    pages = []

    def add(slug, title, *parts):
        pages.append((slug, title, _render("\n\n".join(parts), root, version)))

    install = readme["Quick start"]
    task = readme["From one sentence to a task card"]
    main_chat = guide["Reading the main conversation at different window widths"]
    parallel = readme["How can I see which agents are running at the same time?"]
    suggestions = readme["Next-step suggestions in DSH sessions"]
    delivery = guide["Comparing delivery before and after optimization"]
    setup = guide["Create a team from a DSH session"]

    add("start", "Quick start",
        "> **Confirm permissions before installing**\n>\n> " + _part(install, "Use in a trusted workspace"),
        "## Install Wenyuan Pavilion",
        _part(install, "**Desktop**", "Click **Wenyuan Pavilion**"),
        "## Create a project from one sentence",
        _part(task, "When you open Wenyuan Pavilion for the first time"),
        "You can start with a small trial goal that states the result you want to see and how to check it.",
        "```text\nDescribe the order export, verify once with a Chinese order and once with an English order, and attach the export sample and check results.\n```",
        "[View new project](gallery.html#6) · [Assign a task to an existing project](dispatch.html) · [Installation troubleshooting](trouble.html)")

    add("dispatch", "Dispatch and assignment",
        _part(task, "In the project's main conversation"),
        main_chat,
        "## Follow up after sending",
        _part(task, "**Open the task center to follow up."),
        "## Create cards in batches from a DSH session",
        guide["Create and assign cards from a DSH session"],
        "[View main conversation](gallery.html#5) · [View board](gallery.html#8) · [Talk directly with members](teams.html) · [Orchestrate parallel tasks](workflow.html)")

    add("workflow", "Workflow canvas and concurrency",
        "In **Task center → Dependencies**, drag the canvas to pan, scroll with the mouse wheel or pinch with two fingers to zoom. Click **Fit view** for an overview, and **Locate current task** to return to the step in progress. Follow the orange arrows to find prerequisite tasks that are still waiting, and click a card number for details.",
        "[Open workflow canvas](gallery.html#13) · [View large image](gallery.html#14) · [Zoom out to see the whole](gallery.html#15)",
        "## Arrange parallel steps",
        _part(readme["Which steps can run together?"], "Use **+ Assign task**").split("In the image below")[0],
        _part(readme["Which steps can run together?"], "Members share"),
        "## Why some tasks wait",
        "When seven independent task cards share six slots, the first member to release a slot lets the head of the queue fill it. If the seventh card must summarize the first six results, it waits until all six pass acceptance. Dependencies still apply even when members are idle.",
        "## Adjust the concurrency limit",
        _part(parallel, "**Can we have more than six people?"),
        _part(parallel, "In the **Concurrency and queue** panel").split("In the image below")[0],
        _part(parallel, "**Why do members"),
        "[View independent tasks](gallery.html#16) · [How review is divided](reviews.html)")

    add("reviews", "Parallel review and re-review",
        guide["How review is divided"],
        "[Queue with one QA](gallery.html#1) · [Add a second QA](gallery.html#2) · [Multi-member parallel review](gallery.html#4)",
        "## Check evidence, return or pass",
        _part(task, "**Returning and re-reviewing"),
        _part(delivery, "When a reviewer returns a task"),
        "## Compare two deliveries",
        "Open the submission and acceptance records in task details and compare the return comments with the added evidence. Click **Replay** to step through what happened. The text of task discussions and replays supports Markdown, so you can read lists and code blocks directly. To compare two tasks, click Compare on the two cards in turn.",
        "[View task comparison](gallery.html#17) · [View inbox](gallery.html#12)",
        "## Check code and test results",
        _part(delivery, "For code tasks,", "In **Overview"),
        _part(delivery, "Submission evidence also supports"))

    add("workspace", "Workspace and task details",
        _part(guide["Workbench data and drill-down checklist"], "The workbench centers", "To trace from one dispatch"),
        "[Sidebar expanded](gallery.html#27) · [Collapsed manually](gallery.html#28) (DSH Web simulating the macOS layout)",
        "## Reading the main conversation at different window widths", main_chat,
        "[Main conversation with sidebar expanded](gallery.html#29) · [Main conversation in a narrow window](gallery.html#30)",
        "[Quick find](gallery.html#7) · [List](gallery.html#9) · [Overview](gallery.html#10) · [View linked flow diagram](./GUIDE.md#workbench-data-and-drill-down-checklist)",
        "## From dispatch to task", guide["From dispatch to task"],
        "## Task details", guide["Task details"],
        "## Tracing summaries to their sources", guide["Tracing summaries to their sources"],
        "## How records are linked", guide["Linking rules and boundaries"])

    add("next-step", "Next-step suggestions",
        _part(suggestions, "Open an existing session", "When you want model analysis"),
        "## Choose a suggestion mode",
        _part(suggestions, "When you want model analysis", "Go to **Overview"),
        "## From one draft to engineering suggestions",
        _part(suggestions, "For example, a schedule"),
        _part(suggestions, "Click the **sparkle icon**"),
        _part(suggestions, "The **document icon**").split("The two images above")[0],
        "[View extra usage for suggestions](cost.html) · [Adjust team prompts](teams.html)")

    add("cost", "Usage, timing, and quality",
        _part(delivery, "In **Overview", "First-review wait"),
        "## Review wait and rework rate",
        _part(delivery, "First-review wait", "When a reviewer returns a task"),
        "## Additional model usage",
        _part(suggestions, "Go to **Overview", "For example, a schedule"),
        "## Compact handoff", guide["Compact handoff"],
        "## Reducing repeated wake-ups and context overhead", guide["Reducing repeated wake-ups and context overhead"],
        "[View the historical single-task benchmark and statistical boundaries](./README.md#single-task-benchmark)")

    add("teams", "Team setup and management",
        "## Talk directly with members", guide["Talk directly with members"],
        "[View member conversation](gallery.html#25) · [View the new member profile](gallery.html#26) · [View team management](gallery.html#11)",
        "## Create a team from a DSH session",
        _part(setup, "In a DSH session with an existing working directory", "Running projects"),
        _part(setup, "When you need one confirmation"),
        "## Adjust members and roles", guide["Adjust the roster from a DSH session"],
        "## Adjust team prompts", _part(readme["Adjust team prompts"], "Open **Team management", "!["),
        "## Trial run a team with one sample", guide["Start with a blueprint"])

    add("routine", "Background work and project memory",
        guide["Background work"],
        "## How to continue after downtime", _part(setup, "Running projects"),
        "[View inbox](gallery.html#12) · [View the full guide](./GUIDE.md#background-work)")

    add("skills", "Skills and SkillOpt",
        guide["Skills and SkillOpt"],
        "## Configure skills by role",
        "Open a member profile in team management and check responsibilities and installed skills. First validate the effect with a task card that has clear acceptance criteria, and keep a sample delivery that can be re-run.",
        "[View team management](gallery.html#11) · [View review methods](reviews.html)")

    add("trouble", "Installation and runtime troubleshooting",
        "## 503 when opening Wenyuan Pavilion", guide["503 after opening Wenyuan Pavilion"],
        "## No new task after dispatch",
        "First check the dispatch receipt, then check whether the project has a working directory and whether **Project run** is on. Delivered means the message entered the lead's session. Open **Running** to distinguish members waiting for a run slot from tasks waiting for a reviewer.",
        "## Memory protection during long runs", readme["Memory protection during long sessions"],
        f"[Submit an issue]({REPO}/issues/new/choose) · [View recent updates](changes.html)")

    changes = list(_sections(root / "CHANGELOG.md", "h2"))[:4]
    add("changes", "Recent updates",
        *(f"## {tag}\n\n{body}" for tag, body in changes),
        "[View the full changelog](./CHANGELOG.md)")
    return pages
