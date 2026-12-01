# PR screenshots

Any PR that changes UI carries screenshots in its body. `gh` cannot upload images, so they go through `scripts/pr-screenshot.sh`, never the GitHub web UI and never a commit on the PR branch.

1. Capture only what shows the change: a before and an after per item when you have them. Never capture passwords, tokens, typed-in credentials or real customer personal data. Save captures outside the repo (`dir=$(mktemp -d -t pr-shots)`) so they never show in git status.
2. Upload from inside the repo: `scripts/pr-screenshot.sh <pr-number> <image1> [image2 ...]`. It prints one `<img ... width="300">` tag per file, in order, and deletes the inputs after a successful push (`PR_SCREENSHOT_KEEP=1` keeps them). Use `PR_SCREENSHOT_WIDTH=600` for desktop screenshots. A second run for the same PR continues the numbering.
3. Put the tags in the PR body's `## Screenshots` section, each with a short bold label. Phone shots go two to a row:

   | **BEFORE:** x | **AFTER:** y |
   | ------------- | ------------ |
   | <img ...>     | <img ...>    |

   Write it with `gh pr edit <pr-number> --body-file <file>`. Keep the `<img>` tags as printed: never convert them to `![](...)`, and never mix the two forms.

4. Verify: `gh pr view <pr-number> --json body -q .body | grep -o 'pr-assets/<pr-number>/asset[0-9]*' | wc -l` must equal the number of images.

The ref is `refs/pr-assets/main`. Never move it under refs/heads, or GitHub starts listing it as a branch with a push banner. To remove a PR's assets, push a commit to the ref that drops `.pr-assets/<pr-number>/`.
