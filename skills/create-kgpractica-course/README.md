# KGPractica course template

An AI uses this template to write a whole KGPractica course from your syllabus. It contains instructions and formats, not a sample course.

## With KGPractica

In a later version, Teach will do these steps for you. Until then, use an AI tool that can work in a folder.

## With your own AI tool

1. Copy this folder and give it your course's name.
2. Fill in `authoring/brief.md`. Paste your lesson plan at the end.
3. Open the folder in your AI tool and say: **"Read AGENTS.md and do step 1."**
4. Read `authoring/blueprint.json`, ask for changes, and approve it.
5. Say: **"Do steps 2A, 2B and 2C for module 1."** Look at the result, then continue with the next module. After the last one, say **"Do step 3."**
   A strong model can do several modules in one go. With a small or free model, ask for one step at a time and start a new chat for each module.
6. Check the course:
   - `kgpractica-validate course --quality`
   - `node scripts/protect.mjs course` turns on encrypted student work. Open Teach once first. Add `--check` before a SOI-AD release, or `--share LOGIN` to add a co-trainer.
7. If anything has to be fixed, give the report to the AI and say: **"Do step 4."**
8. Open every module yourself. The check finds broken files and thin lessons. It cannot tell whether a fact is right.

## What to publish

Publish only the contents of `course/`, in a new repository of its own. `authoring/` holds your notes and the answers, so keep it private.

Answers to automatically marked questions are still inside the course files, because the app marks them offline. Use supervised tests for marks that matter.
