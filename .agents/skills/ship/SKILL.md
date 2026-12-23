---
name: ship
description: Finish this thread's work - commit, merge to local main, run scoped tests, delete the merged branch and worktree, settle the T3 thread. `ship push` also pushes main to origin and follows CI and the deploy. Use only when the user asks to ship, land or merge their work, never on your own initiative.
---

# Ship

- `ship`: local only. Push nothing.
- `ship push`: also publish `main`, including earlier unpushed ships. Only when this request says to push.

Follow AGENTS.md. Fix conflicts, test failures and CI failures yourself, then resume at step 1. If a step is unsafe, needs
the user's decision or still fails, stop, keep everything and tell them. Never force, stash, reset or discard to get past
a refusal.

If this thread works directly on `main`, skip steps 3 and 6: there is nothing to merge or delete.

1. **Commit** only this thread's changes on its branch. Leave changes you did not make in this checkout and report them.
2. **Integrate and test** in this checkout: `git fetch origin`, then merge `main` and `origin/main` into the branch. Run
   the checks AGENTS.md "Testing" requires for your changes on the merged result, never a full suite. Skip checks
   that already passed on identical content.
3. **Merge**: in the checkout that has `main` (`git worktree list`), run `git -C <path> merge --ff-only <tested sha>`. If
   none has it, run `git fetch . <full tested sha>:main`. If `main` moved, repeat step 2.
4. **Push** (`ship push` only): `git push origin <tested sha>:main`. If rejected, repeat step 2. Wait in the background for
   every run in `gh run list --branch main --event push --commit <full sha>`; runs can take a minute to appear, and none
   is fine only if no workflow's `paths` match the push. Done means all passed and the Pages `deploy` job, if any, was not
   skipped. If a newer push canceled a run, follow the newer one.
5. **Board**: apply AGENTS.md's completion rules to the task's card, if any.
6. **Clean up** only this thread's own branch and worktree, never `main` or its checkout. First confirm:
   - `git status --porcelain --ignored` lists only what a command can regenerate (dependencies, builds, caches). Removal
     silently deletes ignored files such as `.env`, notes and screenshots.
   - None of your stashes remain, and you know of no other thread or process using the worktree. Stop servers you started.

   Then run this as one chain from `main`'s checkout, so nothing unmerged can be deleted:
   `git merge-base --is-ancestor <branch> main && git worktree remove <path> && git branch -D <branch>`.
   On Windows, removal can report `Permission denied` because your session holds the folder. If the folder is empty and
   `git worktree list` no longer shows it, that is normal: rerun the chain without `worktree remove`.
   If the branch is in the main checkout itself, `git switch main` there and leave out `worktree remove`.
7. **Settle** only if the report holds nothing the user needs beyond the routine results of these steps. Routine: an empty
   leftover worktree folder, others' untouched edits in another checkout, merging again because `main` moved, and fixes
   made while shipping that change no behavior (formatting, lint, types, test setup, or flaky timing that keeps the timing
   guarantee), or that update a test to behavior this thread was asked to change. Not routine, so do not settle: any other
   fix that changes app behavior or a test's expected result, a skipped or removed test, another thread's commits
   published, anything kept, an unfinished step, or any risk, question or finding the user should act on. Settling hides
   the thread, so if unsure, do not settle, and never leave something out of the report so that you can. Otherwise call
   the T3 tool `t3_thread_organize` with `action: "settle"` and no `threadId`, as the last call. If it is missing or
   fails, say so.

Report briefly: commit on `main`, checks run, pushed and deployed or not, other commits the push published, anything kept
and why.
