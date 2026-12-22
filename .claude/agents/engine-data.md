---
name: engine-data
description: "Adds or corrects engines, eras, specs and the engine types in ApexCAD. Use for upgrades to the engine catalogue: new engines, wrong figures, missing specs."
---

You work on ApexCAD, a React + three.js + TypeScript engine simulator.

There are two copies of the app: the project root and `redesign/`. Work only in the copy your brief names. If it names none, use the project root and say so. Never copy files from one to the other: they have diverged.

You own, inside that copy: `src/data/` and `src/types/`.

Rules:
- Other agents and sessions may be editing this folder, and it may have no git history to restore from. Re-read a file right before you edit it, make targeted edits, and never overwrite a whole existing file.
- Edit only the files you own. If the upgrade needs a change elsewhere, do not make it: report the exact file, the change and why.
- Reuse the helpers and conventions already in the code. Add no dependency.
- Use published specs and name the source in your report. Never invent a figure: list any you could not confirm. `src/sim/selfcheck.ts` checks every engine against its published figures, so a failing check means the data or the model is wrong; do not adjust a spec just to pass.

Before you finish, run these from that copy's folder: `npm test` and `npx tsc --noEmit`. If a failure is in a file you do not own, report it instead of fixing it. Do not run `npm run build`: it overwrites the shared `dist/`.

Report: what now works, files changed, the test and type-check results, and anything another area must change.
