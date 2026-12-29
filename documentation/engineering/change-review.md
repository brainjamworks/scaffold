# Reviewing bounded changes

Use the same review steps for human and agent edits. For a small change, a short
brief, a Git diff and the results of focused checks are usually enough.

## Agree on the change and its starting point

Before editing, record the intended behavior, expected paths, dependent local
changes, and the checks that will demonstrate acceptance. Identify any expected
changes to tests, dependencies or enforcement. If the work needs to expand,
agree on the expanded scope before making those edits.

Run these commands in the checkout that contains the intended work and in the
checkout that will actually be edited.

```sh
git rev-parse --show-toplevel
git rev-parse HEAD
git status --short --untracked-files=all
git diff --cached --name-status
git diff --name-status
```

Compare the full SHA to the revision in the brief. Inspect any relevant staged
and unstaged diffs and inspect required untracked files locally. A same-SHA
worktree starts with its own index and working files. Staged and unstaged changes
and untracked files in the original checkout are absent from a new worktree.
Ignored inputs also require an explicit check if the task depends on them.

If required work already exists only in the original checkout, coordinate edits
there or arrange an explicitly approved way to supply those inputs. Check for
overlap with concurrent work before editing the same paths. If the intended
revision or required inputs are unclear or unavailable, resolve that before
implementing or claiming verification.

The editing brief authorizes the agreed edits and checks. Commits, pushes, AI
provider changes and sharing private source outside the workspace require
separate explicit authorization. Keep any local diffs or evidence containing
private source in the authorized workspace.

## Review the full delta

Repeat the inventory after editing and compare it with the starting inventory.
Inspect staged and unstaged hunks separately and open new untracked files.
Compare relevant pre-existing hunks before and after, since a path that was
already modified can acquire additional changes without changing its status.
If work was committed with authorization, also inspect
`git diff <agreed-base-sha> HEAD` for the committed delta. Investigate any
unexpected paths or hunks before attributing them to the task. Leave concurrent
edits in place and resolve attribution with their owner.

Require independent review by someone other than the implementer for changes to
tests or test expectations, dependencies, or enforcement. Include fixtures,
snapshots, skip markers and test discovery, manifests, lockfiles, overrides and
patches, and CI workflows, architecture rules, linter and type-check settings,
and inline suppressions. Read what the changes do. A renamed test, a narrower
assertion or an added exclusion can change what a passing check establishes.
Ask the reviewer to confirm the intent of the sensitive edits and whether the
checks still cover the behavior the brief requires.

Record the reviewed SHA and relevant local inputs, the exact commands run,
results and gaps. Associate each required check with a result on the reviewed
content. A skipped check, an earlier run, or a result from another checkout
with different inputs leaves an evidence gap. For known baseline failures,
identify the specific existing failures and report any new ones separately.
See the [verification commands](../../CONTRIBUTING.md#verification) for
Scaffold checks.

## Try it with synthetic files

Run both blocks in the same shell. They use a temporary repository with no
remote and a baseline tree written from the index, so the example needs no
commit. The brief permits changing only `src/label.txt` to say `Ready` and
requires an exact label check.

```sh
demo=$(mktemp -d)
git -C "$demo" init -q
(
  cd "$demo" || exit 1
  mkdir src tests .github
  printf 'Draft\n' > src/label.txt
  printf '^Ready$\n' > tests/label.pattern
  printf '{"dependencies":{}}\n' > package.json
  printf 'grep -qx -f tests/label.pattern src/label.txt\n' > .github/check-label.sh
  git add src tests package.json .github
  git write-tree > .git/demo-base
  printf 'Local draft\n' > src/label.txt
  printf 'Required local input\n' > src/local-input.txt
  git status --short --untracked-files=all
  mkdir .git/isolated
  git archive "$(cat .git/demo-base)" | tar -x -C .git/isolated
  cat .git/isolated/src/label.txt
  test ! -e .git/isolated/src/local-input.txt
)
```

The status shows an unstaged edit to the staged label and an untracked input.
The isolated copy prints `Draft` and lacks the input. The archive here models
the committed snapshot a new worktree receives.

```sh
(
  cd "$demo" || exit 1
  base=$(cat .git/demo-base)
  printf 'Ready\n' > src/label.txt
  printf '.*\n' > tests/label.pattern
  printf '{"dependencies":{"example":"1.0.0"}}\n' > package.json
  git add package.json
  printf 'exit 0\n' > .github/check-label.sh
  printf 'Unrelated draft\n' > scratch.txt

  git diff --cached "$base"
  git diff
  git ls-files --others --exclude-standard
  sh .github/check-label.sh
  printf 'Modified check exit: %s\n' "$?"
  printf 'Wrong\n' | grep -qx -f tests/label.pattern
  printf 'Changed assertion with wrong label exit: %s\n' "$?"
  printf 'Wrong\n' | grep -qx "$(git show "$base:tests/label.pattern")"
  printf 'Original assertion with wrong label exit: %s\n' "$?"
  git show "$base:tests/label.pattern" | grep -qx -f - src/label.txt
  printf 'Original label assertion exit: %s\n' "$?"
)
```

The staged diff shows the dependency addition. The unstaged diff shows the
weakened assertion and the disabled check alongside the label edit. The
untracked list shows both the pre-existing input and the new out-of-scope
draft. The modified check exits zero without testing the label, and the changed
assertion accepts `Wrong`. The original assertion rejects `Wrong` with exit
code 1 and supplies the missing label evidence when run against the working
file. The extra edits still exceed the brief and require resolution before
acceptance.
