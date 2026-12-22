---
name: council
description: "Convenes the ApexCAD council: the project's specialist agents each give an independent opinion on a question, a skeptic attacks the result, and one decision comes back. Use only when the user asks for the council, by /council or in words such as 'ask the council'."
argument-hint: "[question or idea]"
---

Question for the council: $ARGUMENTS

If no question is given, use: "What is the single most valuable next upgrade to ApexCAD?"

You are the chair. The council advises and changes no files. The user asking for the council is their request to start these agents.

## 1. Frame

Write a brief of a few lines: the question, the realistic options if there are any, and the facts from this conversation that a member could not know. Do not say which option you or the user prefer: it biases the members. The app is the project root (`src/`), not `redesign/`, unless the user names `redesign/`.

Note the output of `git status --short`.

## 2. Opinions

Seat every member whose area the question touches, at least two. Seat all four for a question about direction or priorities.

| Agent | Speaks for |
|---|---|
| `engine-data` | Correct, sourced specs and the engine catalogue |
| `sim-physics` | Believable physics and sound, and the checks that prove it |
| `scene-3d` | The 3D view, its detail and its frame rate |
| `ui-panels` | What the person using the app sees, understands and can reach |

Start them all in one message so that none sees another's answer. Give each the same brief, plus:

> You are sitting on a council. Advise only: edit no files and skip your usual test and type-check runs. Read the code before you give an opinion on it. Answer in at most 250 words: your recommendation, the strongest reason for it with `file:line` evidence, what it costs in your area, the biggest risk, and what would change your mind. Disagree with the premise if it is wrong. Say what you could not check.

Wait for every member. If one fails, go on without it and name the empty seat in the decision.

## 3. Skeptic

Start one `general-purpose` agent with the brief, every opinion in full, and:

> You are the council's skeptic. Edit no files. Check the claims the opinions depend on against the code, and say which are false or unproven. Then make the best case against the leading recommendation, including doing nothing or something smaller. If it survives, say so plainly. At most 250 words.

## 4. Decide

Check any disputed fact in the code yourself. Weigh the evidence, not the number of votes. Compare `git status --short` with step 1 and report any file that changed.

Answer the user with:

1. **Decision:** one or two sentences.
2. **Why:** the reasons that settled it.
3. **Dissent:** who disagreed and their best point, or "none". Never hide a split.
4. **First step:** one bounded action, and the agent that owns it.

Then stop. Build it only when the user says to, and give each piece to the agent that owns those files.
