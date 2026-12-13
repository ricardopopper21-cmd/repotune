# RepoTune

**Find broken references, duplicate assets and scripts that can delay rendering.** Get a file, a line where possible, and a suggested fix for every finding.

[**Download RepoTune.html**](https://github.com/ricardopopper21-cmd/repotune/raw/refs/heads/main/dist/RepoTune.html) · [Browse the source](index.html) · [Report a false positive](https://github.com/ricardopopper21-cmd/repotune/issues/new)

Open the downloaded file in a modern browser. Start with **Try demo**, paste a public GitHub URL, or choose a ZIP or folder. Local scans run on your device. You can save the full report as Markdown and share it with a maintainer.

![RepoTune scanning a demo store and suggesting a JSON fix](docs/preview.png)

## A quick example

Your app imports `./Mod.js`. The file on disk is `mod.js`. It works on your laptop and fails on Linux.

| File | Evidence | Suggested fix |
| --- | --- | --- |
| `app.js` line 2 | Filename capitalization differs | Change the import to `./mod.js` |
| `index.html` line 7 | A script runs while the page is still parsing | Try `defer` and test the order of dependent scripts |
| `old/logo.png` | 24 KiB identical to `logo.png` | Reuse the original after checking references and packaging |

The **Case fix** button appears when RepoTune can prepare a patch for a simple filename mismatch. It never writes to the project. Read the patch before applying it, then run your tests and scan again.

## Use the CLI

Clone this repository and use Node.js 22 or newer. No packages to install.

```sh
node cli.js ../my-project
node cli.js ../my-project.zip --markdown > report.md
node cli.js ../my-project --json > report.json
node cli.js ../my-project --patch > case-fixes.patch
```

If the patch has changes you want, review it and run these from the RepoTune folder.

```sh
git -C ../my-project apply --check ../repotune/case-fixes.patch
git -C ../my-project apply ../repotune/case-fixes.patch
node cli.js ../my-project
```

Exit codes work in CI. The default `--fail-on error` returns 1 for invalid strict JSON. Use `--fail-on review` for any finding or `--fail-on never` for advisory runs. A completed scan below the chosen threshold returns 0. Bad inputs, unexpected read failures and report limits return 2. Known JSON-with-comments exclusions are informational.

## Check every pull request

Save this as `.github/workflows/repotune.yml` in the project you want to review. The job summary lists suggested fixes. The action reads your checkout and needs no write permission. This example follows the latest version on `main`. For reproducible builds, pin the action to a reviewed commit SHA.

```yaml
name: RepoTune review
on: [pull_request]
permissions:
  contents: read
jobs:
  review:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7.2.0
        with:
          node-version: '22'
      - uses: ricardopopper21-cmd/repotune@main
        with:
          path: '.'
          fail-on: error
```

## Coverage

| Check | What gets reviewed |
| --- | --- |
| Broken or miscapitalized paths | Relative links in Markdown, HTML attributes, CSS URLs and direct JS/TS imports with explicit extensions |
| Asset duplication | Equal-size media candidates from 1 KiB to 8 MiB, confirmed byte for byte |
| Size budgets | Images over 256 KiB and other files over 1 MiB |
| Rendering | Classic scripts in the document head and images without width or height |
| Configuration | Strict JSON syntax and the default failing npm test placeholder |

**Review** means a human should check the context. Some paths are generated during a build. CSS can already reserve space for images. A large asset may be worth keeping. Duplicate bytes count extra copies in the current files, with no estimate of Git history or runtime savings.

The scanner reads text and metadata without executing project code. It uses patterns for references and markup. It can miss dynamic imports, aliases, complex markup and extensionless routes. It skips common JSON-with-comments configs. It does not profile runtime performance or test application logic.

- GitHub scans use the public default branch at one commit. Requests go to GitHub and its raw content host. If rate limited, use a local ZIP.
- The CLI walks the working folder, including untracked files. Common caches, dependencies, Git metadata and environment files are excluded. Review reports and patch context before sharing.
- Limits are 20,000 entries, 64 MiB per standard ZIP, 2 MiB per text file and 48 MiB of selected local file data. GitHub reads up to 80 files and 8 MiB of content. Reports show skipped reads and cap findings at 2,000.
- Patches cover simple, unambiguous single-line references in LF text with nearby context. Complex paths and multiple eligible edits in one file are left for manual review.

## Contributing

Run `node --test tests/engine.test.js`, rebuild with `node build.js`, then run `node cli.js . --fail-on review`. Commit the updated standalone HTML alongside source changes. The browser test uses Playwright and Chromium. See the [test workflow](.github/workflows/test.yml).

For a new rule, include a tiny failing example, a clean example and a fix the reader can try. For a false positive, share a minimal public example and the rule name.

[MIT license](LICENSE)
