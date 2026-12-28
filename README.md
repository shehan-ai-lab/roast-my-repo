# Roast My Repo

Paste a public GitHub repo. The app reads its commits, file tree, README and a few
large files. Simple rules then count the red flags and give the repo a score out of 10.
No AI service, no API key, no login.

**[Try it in your browser](https://shehan-ai-lab.github.io/roast-my-repo/)**

## Run it locally

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server 8765
```

Then open <http://127.0.0.1:8765>. You can also link a roast directly:
`http://127.0.0.1:8765/?repo=psf/requests`.

## How it works

- `roast.js`: pure rules and scoring (no DOM, no network).
- `app.js`: fetches public data from the GitHub API and raw file URLs, then renders the result.
- GitHub's free API allows 60 requests per hour per network. One roast uses 3 API
  requests plus raw file reads, which are not counted in that limit.
- The files are read only in your browser. Nothing is saved or sent anywhere else.

The rules check for: TODO/FIXME comments, very long lines, vague commit messages,
shady filenames (`final_v2_REAL.py`), big text files, a missing or tiny README,
a missing license or description, one-commit or speedrun histories, missing tests,
likely leaked secret keys, committed `node_modules/` or `vendor/` folders, repos
with no commit in the last two years, heavy binary files, and READMEs that still
contain template text.

The result shows the points each finding takes off the score. "Copy roast" also
copies the share link. The browser saves your last six roasts locally (in
`localStorage`); they appear as "Recent" chips under the form. Nothing leaves the
browser.
The score starts at 10 and drops by a fixed amount for each finding, with a minimum of 1.
