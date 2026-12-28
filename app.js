/* Roast My Repo: browser logic (fetch GitHub, render result). */
(function () {
  "use strict";

  const rules = window.RoastMyRepo;
  const API = "https://api.github.com";
  const RAW = "https://raw.githubusercontent.com";

  const form = document.getElementById("roast-form");
  const input = document.getElementById("repo-input");
  const submitBtn = document.getElementById("submit-btn");
  const errorBox = document.getElementById("error-box");
  const loading = document.getElementById("loading");
  const loadingText = document.getElementById("loading-text");
  const result = document.getElementById("result");
  const chips = document.querySelectorAll(".chip");
  const recentBox = document.getElementById("recent");
  const RECENT_KEY = "roast-my-repo:recent";
  const RECENT_LIMIT = 6;

  let busy = false;

  function FriendlyError(message, status) {
    this.name = "FriendlyError";
    this.message = message;
    this.status = status || 0;
  }
  FriendlyError.prototype = Object.create(Error.prototype);

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function readRecent() {
    try {
      const list = JSON.parse(window.localStorage.getItem(RECENT_KEY) || "[]");
      if (!Array.isArray(list)) return [];
      return list.filter(function (item) {
        return item && typeof item.repo === "string" && typeof item.score === "number";
      }).slice(0, RECENT_LIMIT);
    } catch (_err) {
      return [];
    }
  }

  function saveRecent(owner, repo, roast) {
    const full = owner + "/" + repo;
    const next = [{ repo: full, score: roast.score, verdict: roast.verdict, tone: roast.tone }]
      .concat(readRecent().filter(function (item) { return item.repo !== full; }))
      .slice(0, RECENT_LIMIT);
    try {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch (_err) { /* storage off or full: skip */ }
    renderRecent();
  }

  function renderRecent() {
    if (!recentBox) return;
    const list = readRecent();
    if (list.length === 0) {
      recentBox.hidden = true;
      return;
    }
    const nodes = [el("span", null, "Recent:")];
    list.forEach(function (item) {
      const chip = el("button", "chip recent-chip", item.repo + " · " + formatScore(item.score));
      chip.type = "button";
      chip.setAttribute("data-repo", item.repo);
      chip.title = item.verdict;
      chip.addEventListener("click", function () {
        input.value = item.repo;
        roast(item.repo);
      });
      nodes.push(chip);
    });
    recentBox.replaceChildren.apply(recentBox, nodes);
    recentBox.hidden = false;
  }

  function setQuery(repoText) {
    try {
      const url = repoText
        ? window.location.pathname + "?repo=" + encodeURIComponent(repoText)
        : window.location.pathname;
      window.history.replaceState(null, "", url);
    } catch (_err) { /* file:// or old browser: skip */ }
  }

  async function gh(path) {
    let res;
    try {
      res = await fetch(API + path, {
        headers: { Accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(15000)
      });
    } catch (_err) {
      throw new FriendlyError("Could not reach GitHub. Check your internet connection and try again.");
    }

    if (res.ok) return res.json();

    let data = null;
    try { data = await res.json(); } catch (_err) { /* ignore */ }

    if (res.status === 404) {
      throw new FriendlyError("I could not find that repo. Check the spelling, and make sure it is public.", 404);
    }
    if (res.status === 409) {
      throw new FriendlyError("This repo is empty. There is nothing to roast yet.", 409);
    }
    if (res.status === 403 || res.status === 429) {
      const remaining = res.headers.get("x-ratelimit-remaining");
      const message = remaining === "0"
        ? "GitHub's free limit for this network is used up. Wait about an hour, then try again."
        : (data && data.message ? "GitHub said no: " + data.message : "GitHub said no (403). Try again in a moment.");
      throw new FriendlyError(message, res.status);
    }
    throw new FriendlyError(
      data && data.message ? "GitHub error: " + data.message : "GitHub error (" + res.status + "). Try again.",
      res.status
    );
  }

  function rawUrl(owner, repo, branch, path) {
    const ref = String(branch).split("/").map(encodeURIComponent).join("/");
    const file = String(path).split("/").map(encodeURIComponent).join("/");
    return RAW + "/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/" + ref + "/" + file;
  }

  async function fetchRaw(owner, repo, branch, path) {
    try {
      const res = await fetch(rawUrl(owner, repo, branch, path), {
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) return null;
      return await res.text();
    } catch (_err) {
      return null;
    }
  }

  async function fetchSamples(owner, repo, branch, paths) {
    const contents = await Promise.all(paths.map(function (path) {
      return fetchRaw(owner, repo, branch, path);
    }));
    const files = [];
    contents.forEach(function (content, index) {
      if (typeof content === "string") files.push({ path: paths[index], content: content });
    });
    return files;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  /* Render text that may contain `code` spans, without using innerHTML. */
  function appendRichText(parent, text) {
    const parts = String(text).split("`");
    parts.forEach(function (part, index) {
      if (!part) return;
      if (index % 2 === 1) parent.append(el("code", "inline-code", part));
      else parent.append(document.createTextNode(part));
    });
  }

  function formatNumber(value) {
    const number = Number(value) || 0;
    try {
      return number.toLocaleString("en-US");
    } catch (_err) {
      return String(number);
    }
  }

  function formatScore(score) {
    return Number.isInteger(score) ? String(score) : score.toFixed(1);
  }

  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function hideError() {
    errorBox.hidden = true;
    errorBox.textContent = "";
  }

  function setBusy(state) {
    busy = state;
    submitBtn.disabled = state;
    input.disabled = state;
    loading.hidden = !state;
  }

  function buildShareText(owner, repo, roast, link) {
    const lines = [
      "Roast My Repo — " + owner + "/" + repo,
      "Score: " + formatScore(roast.score) + "/10 — " + roast.verdict,
      ""
    ];
    if (roast.findings.length === 0) {
      lines.push("• No red flags found. Suspiciously clean.");
    } else {
      roast.findings.forEach(function (finding) {
        lines.push("• [" + finding.label + "] " + finding.text.replace(/`/g, ""));
      });
    }
    lines.push("", roast.quip);
    if (link) lines.push("", "Roast it yourself: " + link);
    return lines.join("\n");
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_err) { /* fall through to the old way */ }

    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (_err) { ok = false; }
    area.remove();
    return ok;
  }

  function renderResult(owner, repo, repoInfo, commits, tree, roast, sampledFiles) {
    result.replaceChildren();
    result.hidden = false;

    /* Score card */
    const card = el("article", "score-card tone-" + roast.tone);

    const ring = el("div", "ring");
    ring.style.setProperty("--pct", "0");
    ring.setAttribute("role", "img");
    ring.setAttribute("aria-label", "Score: " + formatScore(roast.score) + " out of 10");
    const ringInner = el("div", "ring-inner");
    ringInner.append(el("span", "score-num", formatScore(roast.score)), el("span", "score-max", "/10"));
    ring.append(ringInner);

    const info = el("div", "score-info");
    info.append(el("p", "verdict", roast.verdict));

    const link = el("a", "repo-link", owner + "/" + repo);
    link.href = repoInfo.html_url || "https://github.com/" + owner + "/" + repo;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    info.append(link);

    if (repoInfo.description) {
      info.append(el("p", "repo-desc", repoInfo.description));
    }

    const stats = el("ul", "stats");
    const blobCount = tree.filter(function (item) { return item && item.type === "blob"; }).length;
    const statItems = ["★ " + formatNumber(repoInfo.stargazers_count) + " stars"];
    if (repoInfo.language) statItems.push(repoInfo.language);
    statItems.push(
      formatNumber(blobCount) + (blobCount === 1 ? " file" : " files"),
      commits.length + (commits.length === 1 ? " commit read" : " commits read"),
      sampledFiles + (sampledFiles === 1 ? " file read" : " files read")
    );
    statItems.forEach(function (text) { stats.append(el("li", null, text)); });
    info.append(stats);

    card.append(ring, info);
    result.append(card);

    /* Findings */
    const list = el("ul", "roast-list");
    if (roast.findings.length === 0) {
      const clean = el("li", "finding clean");
      clean.append(el("span", "finding-label", "Spotless"));
      clean.append(el("p", "finding-text", "No TODO graveyard, no shady filenames, no monster files. I am almost disappointed."));
      list.append(clean);
    } else {
      roast.findings.forEach(function (finding, index) {
        const item = el("li", "finding");
        item.style.setProperty("--i", String(index));
        const head = el("div", "finding-head");
        head.append(el("span", "finding-label", finding.label));
        if (finding.penalty > 0) {
          head.append(el("span", "finding-penalty", "\u2212" + finding.penalty.toFixed(1) + " pts"));
        }
        item.append(head);
        const text = el("p", "finding-text");
        appendRichText(text, finding.text);
        item.append(text);
        if (finding.evidence) item.append(el("code", "finding-evidence", finding.evidence));
        list.append(item);
      });
    }
    result.append(list);

    /* Final quip */
    const quip = el("p", "quip");
    appendRichText(quip, roast.quip);
    result.append(quip);

    /* Actions */
    const actions = el("div", "actions");
    const copyBtn = el("button", "btn btn-primary", "Copy roast");
    copyBtn.type = "button";
    copyBtn.addEventListener("click", async function () {
      const ok = await copyText(buildShareText(owner, repo, roast, window.location.href));
      copyBtn.textContent = ok ? "Copied!" : "Copy failed";
      window.setTimeout(function () { copyBtn.textContent = "Copy roast"; }, 2000);
    });
    const againBtn = el("button", "btn btn-ghost", "Roast another");
    againBtn.type = "button";
    againBtn.addEventListener("click", function () {
      result.hidden = true;
      result.replaceChildren();
      input.value = "";
      setQuery("");
      input.focus();
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    });
    actions.append(copyBtn, againBtn);
    result.append(actions);

    /* Animate the ring after it is in the page. */
    window.requestAnimationFrame(function () {
      ring.style.setProperty("--pct", String(roast.score * 10));
    });

    result.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    saveRecent(owner, repo, roast);
  }

  async function roast(raw) {
    if (busy) return;
    hideError();
    result.hidden = true;
    result.replaceChildren();

    const parsed = rules.parseRepoInput(raw);
    if (!parsed) {
      showError("Type a repo like owner/repo, or paste a GitHub link.");
      input.focus();
      return;
    }

    const owner = parsed.owner;
    const repo = parsed.repo;

    input.value = owner + "/" + repo;
    setQuery(owner + "/" + repo);
    setBusy(true);
    loadingText.textContent = "Finding the repo…";

    try {
      const repoInfo = await gh("/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo));
      const branch = repoInfo.default_branch || "main";

      loadingText.textContent = "Reading the commits…";
      const commitsRes = await gh("/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/commits?per_page=100");
      const commits = Array.isArray(commitsRes) ? commitsRes : [];

      loadingText.textContent = "Reading the file tree…";
      let tree = [];
      try {
        const treeRes = await gh(
          "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) +
          "/git/trees/" + encodeURIComponent(branch) + "?recursive=1"
        );
        tree = Array.isArray(treeRes.tree) ? treeRes.tree : [];
      } catch (err) {
        if (err.status === 409) tree = [];
        else throw err;
      }

      if (commits.length === 0 && tree.length === 0) {
        throw new FriendlyError("This repo is empty. There is nothing to roast yet.", 409);
      }

      loadingText.textContent = "Reading a few files…";
      const samplePaths = rules.selectSamplePaths(tree);
      const files = await fetchSamples(owner, repo, branch, samplePaths);

      let readme = null;
      const readmePath = rules.findReadmePath(tree);
      if (readmePath) {
        const content = await fetchRaw(owner, repo, branch, readmePath);
        if (typeof content === "string") readme = { path: readmePath, content: content };
      }

      loadingText.textContent = "Writing the roast…";
      const roastResult = rules.buildRoast({
        repo: repoInfo,
        commits: commits,
        tree: tree,
        files: files,
        readme: readme
      });

      loading.hidden = true;
      renderResult(owner, repo, repoInfo, commits, tree, roastResult, files.length);
    } catch (err) {
      loading.hidden = true;
      if (err && err.name === "FriendlyError") showError(err.message);
      else showError("Something broke while reading the repo. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    roast(input.value);
  });

  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      input.value = chip.getAttribute("data-repo") || "";
      roast(input.value);
    });
  });

  renderRecent();

  /* A shared link like ?repo=owner/name starts the roast automatically. */
  const initialRepo = new URLSearchParams(window.location.search).get("repo");
  if (initialRepo) {
    input.value = initialRepo;
    roast(initialRepo);
  }
})();
