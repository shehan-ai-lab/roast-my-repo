/* Pure rule engine for Roast My Repo. No DOM, no network. */
(function (root) {
  "use strict";

  const TEXT_EXTENSIONS = new Set([
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "kts",
    "c", "h", "cc", "cpp", "cxx", "hpp", "cs", "php", "swift", "m", "mm", "scala",
    "sh", "bash", "zsh", "sql", "html", "htm", "css", "scss", "sass", "less", "vue",
    "svelte", "lua", "r", "pl", "pm", "dart", "ex", "exs", "clj", "cljs", "groovy",
    "gradle", "yml", "yaml", "toml", "json", "md", "markdown", "mdx", "txt", "rst",
    "adoc", "xml", "proto", "graphql", "gql", "tf", "dockerfile"
  ]);

  const CODE_EXTENSIONS = new Set([
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "kts",
    "c", "h", "cc", "cpp", "cxx", "hpp", "cs", "php", "swift", "m", "mm", "scala",
    "sh", "bash", "zsh", "vue", "svelte", "lua", "r", "pl", "pm", "dart", "ex", "exs",
    "clj", "cljs", "groovy", "gradle"
  ]);

  const LOCK_FILES = new Set([
    "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml",
    "poetry.lock", "pipfile.lock", "cargo.lock", "composer.lock", "gemfile.lock",
    "go.sum", "flake.lock", "bun.lockb", "bun.lock"
  ]);

  const IGNORED_DIR_RE = /^(node_modules|vendor|dist|build|out|target|__pycache__|\.venv|venv|coverage|\.next|\.nuxt|\.git|bower_components)(\/|$)/i;
  const README_RE = /^readme(\.(md|markdown|mdx|txt|rst|adoc))?$/i;
  const TEST_PATH_RE = /(^|\/)(tests?|__tests__|spec|specs|testing)(\/|\.|$)|(^|\/)(test_[^/]+|[^/]+_test\.[^/]+|[^/]+\.(test|spec)\.[^/]+)$/i;
  const VAGUE_COMMIT_RE = /^(fix|fixes|fixed|update|updated|updates?|change|changes?|changed|wip|test|tests?|stuff|misc|minor|oops|final|done|edit|edits?|asdf|aaa+|tmp|temp|commit|save|push|bugfix|hotfix|cleanup|refactor)[.!?]*$/i;
  const SHADY_NAME_RE = /(^|[._\-\s])(final\d*|backup|copy|old|new|temp|tmp|draft|real|actual|latest|untitled|asdf|todo|v[2-9]\d*)([._\-\s]|\d|$)/i;
  const TODO_RE = /\b(TODO|FIXME|HACK|XXX)\b/g;
  const SECRET_RES = [
    /AKIA[0-9A-Z]{16}/,
    /gh[pousr]_[A-Za-z0-9]{36}/,
    /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    /sk-[A-Za-z0-9]{20,}/,
    /xox[baprs]-[A-Za-z0-9-]{10,}/
  ];
  const VENDOR_RE = /^(node_modules|vendor|bower_components)\//i;
  const STALE_DAYS = 730;
  const BINARY_EXTENSIONS = new Set([
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "psd", "mp3", "wav", "ogg", "flac",
    "mp4", "mov", "avi", "mkv", "webm", "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar",
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "exe", "dll", "so", "dylib", "class",
    "jar", "wasm", "bin", "dat", "iso", "dmg"
  ]);
  const TEMPLATE_README_RE = /lorem ipsum|your project (name|title)|\[project (name|title)\]|insert (a )?description here|todo:? add (a )?(description|details|readme|docs)|project description goes here/i;
  const BINARY_TOTAL_LIMIT = 5 * 1024 * 1024;
  const BINARY_SINGLE_LIMIT = 2 * 1024 * 1024;

  function basename(path) {
    return String(path).split("/").pop();
  }

  function extname(path) {
    const name = basename(path);
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  }

  function isIgnoredPath(path) {
    const clean = String(path).replace(/^\/+/, "");
    return IGNORED_DIR_RE.test(clean);
  }

  function isTextCodeFile(path) {
    const name = basename(path).toLowerCase();
    if (LOCK_FILES.has(name)) return false;
    if (name.endsWith(".min.js") || name.endsWith(".min.css") || name.endsWith(".map")) return false;
    return TEXT_EXTENSIONS.has(extname(path));
  }

  function isCodeFile(path) {
    return CODE_EXTENSIONS.has(extname(path));
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
    return Math.round(bytes / 1024) + " KB";
  }

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  /* Accept a full GitHub URL or an owner/repo pair. */
  function parseRepoInput(raw) {
    if (!raw || typeof raw !== "string") return null;
    let text = raw.trim();
    if (!text) return null;
    text = text.replace(/^https?:\/\//i, "");
    text = text.replace(/^(www\.)?github\.com\//i, "");
    text = text.replace(/[?#].*$/, "");
    text = text.replace(/\/+$/, "").replace(/\.git$/i, "");
    const parts = text.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1];
    const valid = /^[A-Za-z0-9_.-]+$/;
    if (!valid.test(owner) || !valid.test(repo)) return null;
    if (owner === "." || owner === ".." || repo === "." || repo === "..") return null;
    return { owner: owner, repo: repo };
  }

  function findReadmePath(tree) {
    const readmes = (tree || []).filter(function (item) {
      return item && item.type === "blob" && typeof item.path === "string" &&
        README_RE.test(basename(item.path)) && !isIgnoredPath(item.path);
    });
    if (readmes.length === 0) return null;
    readmes.sort(function (a, b) {
      const depthDiff = a.path.split("/").length - b.path.split("/").length;
      if (depthDiff !== 0) return depthDiff;
      return a.path.length - b.path.length;
    });
    return readmes[0].path;
  }

  /* Pick up to `limit` text files to read: the biggest ones, README excluded. */
  function selectSamplePaths(tree, limit) {
    const max = typeof limit === "number" ? limit : 5;
    const candidates = (tree || [])
      .filter(function (item) {
        return item && item.type === "blob" && typeof item.path === "string";
      })
      .filter(function (item) {
        return !isIgnoredPath(item.path) && isTextCodeFile(item.path);
      })
      .filter(function (item) {
        if (README_RE.test(basename(item.path))) return false;
        if (typeof item.size !== "number") return true;
        return item.size > 0 && item.size <= 160 * 1024;
      });
    candidates.sort(function (a, b) {
      return (b.size || 0) - (a.size || 0);
    });
    return candidates.slice(0, max).map(function (item) { return item.path; });
  }

  function verdictForScore(score) {
    if (score >= 9) {
      return { title: "Suspiciously clean", quip: "Honestly impressive. Now go ruin it with one more feature.", tone: "good" };
    }
    if (score >= 7) {
      return { title: "Mostly house-trained", quip: "Solid work. A little cleanup and you are dangerous.", tone: "good" };
    }
    if (score >= 5) {
      return { title: "Needs a broom", quip: "Functional chaos. We have all been there.", tone: "mid" };
    }
    if (score >= 3) {
      return { title: "Certified mess", quip: "This repo needs love, a broom, and maybe a hug.", tone: "bad" };
    }
    return { title: "Repo on fire", quip: "I have seen things. Please step away from the keyboard and write a README.", tone: "bad" };
  }

  function buildRoast(data) {
    const repo = (data && data.repo) || {};
    const commits = Array.isArray(data && data.commits) ? data.commits : [];
    const tree = Array.isArray(data && data.tree) ? data.tree : [];
    const files = Array.isArray(data && data.files) ? data.files : [];
    const readme = (data && data.readme) || null;
    const findings = [];

    const blobs = tree.filter(function (item) {
      return item && item.type === "blob" && typeof item.path === "string";
    });
    const localBlobs = blobs.filter(function (item) {
      return !isIgnoredPath(item.path);
    });

    /* 1. TODO / FIXME / HACK / XXX comments in the files we read. */
    const todoTally = { TODO: 0, FIXME: 0, HACK: 0, XXX: 0 };
    files.forEach(function (file) {
      if (!file || typeof file.content !== "string") return;
      const matches = file.content.match(TODO_RE);
      if (!matches) return;
      matches.forEach(function (word) {
        todoTally[word] += 1;
      });
    });
    const todoTotal = todoTally.TODO + todoTally.FIXME + todoTally.HACK + todoTally.XXX;
    if (todoTotal > 0) {
      let penalty;
      if (todoTotal === 1) penalty = 0.3;
      else if (todoTotal === 2) penalty = 0.6;
      else penalty = Math.min(2, 0.5 + todoTotal * 0.1);
      const text = todoTotal === 1
        ? "There is one TODO note in the files I read. A small promise, waiting forever."
        : todoTotal + " TODO/FIXME notes are hiding in the files I read. At this rate, the fixes live only in the backlog's imagination.";
      const evidence = Object.keys(todoTally)
        .filter(function (key) { return todoTally[key] > 0; })
        .map(function (key) { return todoTally[key] + " " + key; })
        .join(" · ");
      findings.push({ label: "TODO graveyard", text: text, evidence: evidence, penalty: round1(penalty) });
    }

    /* 2. Longest line in the files we read. */
    let longest = { length: 0, path: "" };
    files.forEach(function (file) {
      if (!file || typeof file.content !== "string") return;
      file.content.split(/\r?\n/).forEach(function (line) {
        if (line.length > longest.length) {
          longest = { length: line.length, path: file.path };
        }
      });
    });
    if (longest.length >= 160) {
      const penalty = longest.length >= 400 ? 1.5 : 1.0;
      findings.push({
        label: "Monster line",
        text: "One line in `" + basename(longest.path) + "` is " + longest.length +
          " characters long. Blink twice if the Enter key is broken.",
        evidence: longest.path + " — " + longest.length + " chars",
        penalty: penalty
      });
    }

    /* 3. Vague commit messages. */
    const commitLines = commits.map(function (commit) {
      return String((commit && commit.commit && commit.commit.message) || "").split(/\r?\n/)[0].trim();
    }).filter(Boolean);
    const vague = commitLines.filter(function (message) {
      return VAGUE_COMMIT_RE.test(message);
    });
    if (vague.length > 0 && (vague.length >= 2 || vague.length / commitLines.length >= 0.2)) {
      const ratio = vague.length / commitLines.length;
      const penalty = Math.min(1.5, 0.3 + vague.length * 0.15 + (ratio >= 0.35 ? 0.3 : 0));
      const examples = Array.from(new Set(vague)).slice(0, 3)
        .map(function (word) { return "\u201C" + word + "\u201D"; })
        .join(", ");
      findings.push({
        label: "Commit poetry",
        text: vague.length + " of the last " + commitLines.length + " commits say almost nothing: " + examples +
          ". That is not a history; that is a shrug.",
        evidence: vague.length + " vague of " + commitLines.length + " commits",
        penalty: round1(penalty)
      });
    }

    /* 4. Shady filenames like final_v2_REAL.py. */
    const shady = [];
    localBlobs.forEach(function (blob) {
      if (!isTextCodeFile(blob.path) && !README_RE.test(basename(blob.path))) return;
      const name = basename(blob.path);
      if (SHADY_NAME_RE.test(name)) shady.push(name);
    });
    const uniqueShady = Array.from(new Set(shady));
    if (uniqueShady.length > 0) {
      const penalty = Math.min(1.5, 0.5 * uniqueShady.length);
      const names = uniqueShady.slice(0, 3).map(function (name) { return "`" + name + "`"; }).join(", ");
      const extra = uniqueShady.length > 3 ? " and " + (uniqueShady.length - 3) + " more" : "";
      findings.push({
        label: "Suspicious filenames",
        text: names + extra + ". Pick a name and commit to it. I believe in you.",
        evidence: uniqueShady.slice(0, 4).join(" · "),
        penalty: penalty
      });
    }

    /* 5. Largest text file. */
    let largest = null;
    localBlobs.forEach(function (blob) {
      if (README_RE.test(basename(blob.path)) || !isTextCodeFile(blob.path)) return;
      if (typeof blob.size !== "number" || blob.size <= 0) return;
      if (!largest || blob.size > largest.size) largest = { size: blob.size, path: blob.path };
    });
    if (largest && largest.size >= 100 * 1024) {
      const penalty = largest.size >= 300 * 1024 ? 1.5 : 1.0;
      const sizeText = formatBytes(largest.size);
      findings.push({
        label: "Big chonky file",
        text: "`" + largest.path + "` is " + sizeText + ". That is not a file. That is a neighborhood.",
        evidence: largest.path + " — " + sizeText,
        penalty: penalty
      });
    }

    /* 6. README missing or tiny. */
    const readmePath = findReadmePath(tree);
    if (!readmePath) {
      findings.push({
        label: "Documentation?",
        text: "No README. Nobody knows what this repo does, including future you.",
        evidence: "README not found",
        penalty: 1.5
      });
    } else if (readme && typeof readme.content === "string") {
      const length = readme.content.trim().length;
      if (length < 120) {
        findings.push({
          label: "Documentation?",
          text: "The README is " + length + " characters long. Even a fortune cookie says more.",
          evidence: readmePath + " — " + length + " chars",
          penalty: 0.8
        });
      }
    }

    /* 7. License. */
    if (!repo.license) {
      findings.push({
        label: "Legal mystery",
        text: "No license. Legally, this repo is a rumor.",
        evidence: "license: none",
        penalty: 0.7
      });
    }

    /* 8. Repo description. */
    if (!repo.description || !String(repo.description).trim()) {
      findings.push({
        label: "Stealth mode",
        text: "No description on GitHub. The repo exists, but it refuses to explain itself.",
        evidence: "description: empty",
        penalty: 0.4
      });
    }

    /* 9. History quirks. */
    if (commitLines.length === 1) {
      findings.push({
        label: "One-commit wonder",
        text: "The entire history I can see is one commit. No past, no regrets.",
        evidence: "1 commit",
        penalty: 0.3
      });
    } else if (commits.length >= 4) {
      const times = commits.map(function (commit) {
        return Date.parse((commit && commit.commit && commit.commit.author && commit.commit.author.date) || "");
      }).filter(Number.isFinite);
      if (times.length >= 4) {
        const spanHours = (Math.max.apply(null, times) - Math.min.apply(null, times)) / 36e5;
        if (spanHours <= 24) {
          const rounded = Math.max(0.1, round1(spanHours));
          const spanText = rounded <= 1 ? "under an hour" : rounded + " hours";
          findings.push({
            label: "Speedrun history",
            text: times.length + " commits in " + spanText + ". Sleep is optional, I guess.",
            evidence: "oldest → newest: " + rounded + " h",
            penalty: 0.5
          });
        }
      }
    }

    /* 10. No tests, but some real code. */
    const codeFiles = localBlobs.filter(function (blob) {
      return isCodeFile(blob.path) && !LOCK_FILES.has(basename(blob.path).toLowerCase()) &&
        !basename(blob.path).toLowerCase().endsWith(".min.js");
    });
    const hasTests = localBlobs.some(function (blob) { return TEST_PATH_RE.test(blob.path); });
    if (codeFiles.length >= 3 && !hasTests) {
      findings.push({
        label: "Faith-based testing",
        text: codeFiles.length + " code files and not one test file. Faith is not a test plan.",
        evidence: codeFiles.length + " code files · 0 tests found",
        penalty: 0.9
      });
    }

    /* 11. Likely secrets in the files we read. Never show the secret itself. */
    const leakyFiles = [];
    files.forEach(function (file) {
      if (!file || typeof file.content !== "string") return;
      const hit = SECRET_RES.some(function (re) { return re.test(file.content); });
      if (hit) leakyFiles.push(file.path);
    });
    if (leakyFiles.length > 0) {
      const uniqueLeaky = Array.from(new Set(leakyFiles));
      const names = uniqueLeaky.slice(0, 2).map(function (path) { return "`" + path + "`"; }).join(", ");
      const extra = uniqueLeaky.length > 2 ? " and " + (uniqueLeaky.length - 2) + " more" : "";
      findings.push({
        label: "Secret sauce",
        text: "I found something that looks like a secret key in " + names + extra +
          ". Rotate it now, and keep keys out of git.",
        evidence: uniqueLeaky.slice(0, 4).join(" · "),
        penalty: 1.5
      });
    }

    /* 12. Build folders and dependencies committed to git. */
    const vendored = blobs.filter(function (blob) {
      return VENDOR_RE.test(blob.path.replace(/^\/+/, ""));
    });
    if (vendored.length >= 5) {
      const dir = vendored[0].path.replace(/^\/+/, "").split("/")[0];
      findings.push({
        label: "Vendored the universe",
        text: "`" + dir + "/` is committed, with " + vendored.length + " files. The install command exists for a reason.",
        evidence: dir + "/ — " + vendored.length + " files tracked",
        penalty: 1.2
      });
    }

    /* 13. Old repo: newest commit is more than two years old. */
    const newest = commits.reduce(function (best, commit) {
      const time = Date.parse((commit && commit.commit && commit.commit.author && commit.commit.author.date) || "");
      return Number.isFinite(time) && time > best ? time : best;
    }, 0);
    const now = typeof (data && data.now) === "number" ? data.now : Date.now();
    if (newest > 0 && now - newest > STALE_DAYS * 864e5) {
      const days = Math.floor((now - newest) / 864e5);
      const age = days >= 365 ? Math.floor(days / 365) + (Math.floor(days / 365) === 1 ? " year" : " years") : Math.floor(days / 30) + " months";
      findings.push({
        label: "Abandonware",
        text: "Nobody has touched this repo for " + age + ". It is not resting. It is a museum piece.",
        evidence: "newest commit: " + age + " ago",
        penalty: 0.4
      });
    }

    /* 14. Heavy binary files tracked in git. */
    let binaryCount = 0;
    let binaryTotal = 0;
    let binaryBiggest = "";
    let binaryBiggestSize = 0;
    localBlobs.forEach(function (blob) {
      if (!BINARY_EXTENSIONS.has(extname(blob.path))) return;
      if (typeof blob.size !== "number" || blob.size <= 0) return;
      binaryCount += 1;
      binaryTotal += blob.size;
      if (blob.size > binaryBiggestSize) {
        binaryBiggestSize = blob.size;
        binaryBiggest = blob.path;
      }
    });
    if (binaryCount > 0 && (binaryTotal >= BINARY_TOTAL_LIMIT || binaryBiggestSize >= BINARY_SINGLE_LIMIT)) {
      const penalty = binaryTotal >= 20 * 1024 * 1024 ? 1.2 : 0.6;
      const totalText = formatBytes(binaryTotal);
      findings.push({
        label: "Heavy baggage",
        text: binaryCount + (binaryCount === 1 ? " binary file" : " binary files") + " add up to " + totalText +
          " in git. The biggest is `" + binaryBiggest + "`. Git remembers every version of that.",
        evidence: binaryCount + (binaryCount === 1 ? " binary" : " binaries") + " · " + totalText +
          " · biggest: " + binaryBiggest + " (" + formatBytes(binaryBiggestSize) + ")",
        penalty: penalty
      });
    }

    /* 15. README that still has template text. */
    if (readme && typeof readme.content === "string" && readmePath) {
      const readmeLength = readme.content.trim().length;
      const hit = readme.content.match(TEMPLATE_README_RE);
      if (readmeLength >= 120 && hit) {
        findings.push({
          label: "Template README",
          text: "The README still says " + "\u201C" + hit[0] + "\u201D. Placeholders are not documentation.",
          evidence: readmePath + " — \u201C" + hit[0] + "\u201D",
          penalty: 0.4
        });
      }
    }

    findings.sort(function (a, b) { return b.penalty - a.penalty; });
    const totalPenalty = findings.reduce(function (sum, finding) { return sum + finding.penalty; }, 0);
    const score = Math.max(1, Math.min(10, round1(10 - totalPenalty)));
    const verdict = verdictForScore(score);

    return {
      score: score,
      verdict: verdict.title,
      quip: verdict.quip,
      tone: verdict.tone,
      findings: findings
    };
  }

  const api = {
    parseRepoInput: parseRepoInput,
    findReadmePath: findReadmePath,
    selectSamplePaths: selectSamplePaths,
    buildRoast: buildRoast,
    verdictForScore: verdictForScore,
    formatBytes: formatBytes
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RoastMyRepo = api;
})(typeof window !== "undefined" ? window : globalThis);
