# Git Strata

Generate a self-contained HTML report of frequently edited files and file pairs that change together. Use it to find the tests that usually move with a module, or check whether unrelated components keep needing coordinated edits.

## Run

Requires Node.js 20+ and Git. No packages or server needed.

```sh
node strata.cjs /path/to/repository 300 > report.html
node strata.cjs /path/to/repository 300 --json > report.json
node --test strata.test.cjs
```

Open the HTML file in a browser. With no arguments, Strata reads up to 200 non-merge commits reachable from HEAD in the current directory. A merge brings in the commits on both parent branches. The merge itself takes no slot in the limit, and edits made only during merge conflict resolution are omitted. The optional limit ranges from 1 to 2,000. The repository must have at least one commit.

## Shallow clones

A shallow clone can hide the parents of its oldest available commits. Git displays those commits as initial imports, which would inflate file and pair counts. Strata excludes these boundary commits from all counts and percentages. The requested limit applies before that exclusion. A depth-one clone can therefore report zero usable commits.

The HTML report warns when the repository is shallow. JSON includes `shallow` (repository status) and `shallowExcluded` (boundary commits in this sample). To include the missing history, run `git fetch --unshallow` against a complete remote and regenerate the report. Strata never fetches automatically.

## Reading the report

A file edited in 12 of 40 commits gets a 30% bar. If a second file changed alongside it in seven commits, their pair count is seven. This measures editing frequency, not lines changed or defects.

The HTML view lists the top 20 paths and 15 repeated pairs. JSON includes all paths and every pair seen together at least twice. Commits touching more than 50 files count toward file totals only. Renames count as deletion and addition. Git log output is capped at 64 MiB and paths are decoded as UTF-8.

Processing stays local. Reports include file names, so check them before sharing. Tests build temporary Git histories, then clean them up.

Built with OpenAI Codex.
