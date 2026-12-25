# Step 1: write the outline

**You write one file:** `authoring/blueprint.json`. Do not write any course files yet.

## Do this in order

1. **Read the brief.** Write down the subject, the students, the hours and every topic of the lesson plan.
2. **Outcome.** One sentence: what can a student do at the end that you could watch them do? Start with a verb such as build, write, calculate or decide. Not "understand" or "learn about".
3. **Modules.** Usually 4 to 8, about 60 minutes each. Order them so that each one needs only earlier ones. The last module combines everything.
4. **Topics.** Put every topic of the lesson plan into one module and list it under `syllabus`. If a topic does not fit, write `left_out_because` instead of `module`. Never drop a topic silently.
5. **Skills.** 6 to 12 for the whole course. Each starts with "I can". Give each module 1 to 3 of them. A skill may come back in a later module.
6. **Style.** Use `project` when the course uses Python or C and one program can grow through all modules. Otherwise use `topics` and leave out `project`.
7. **Project steps.** At least one per module, numbered 1, 2, 3… through the whole course. After each step the program runs and shows something new. Write what the student sees in `result`.
8. **Situation.** One per module, in one sentence.
9. **Lesson sections.** 5 to 7 per module. Each has one idea, one visual, and what the student does with it. "Reads" is not something to do. The first section of every module is a `picture` of the situation, and so is the hardest idea. For a `picture`, write in `student_does` what is drawn, what the student moves and what they find out: "Drags the trolley closer and sees its two images move apart".
   Under `introduces`, list the words, formulas and techniques that the section explains for the first time, such as `["median", "sorted()"]`. **Each one appears only once in the whole outline.** Go through the levels, the checkpoint and the project step: whatever they need must be introduced in this module or an earlier one, or be something that students know from the start.
10. **Levels.** Copy a level plan from `guide/teaching.md`: Plan A with code, Plan B without. Give each level an ID, the type and rating from the plan, one of the module's skills, and one sentence about the task. `lab` is the ID of the level marked "The lab".
11. **Checkpoint.** Copy the checkpoint plan. Use new IDs that start with `m1-check-`, `m2-check-` and so on.
12. **Placement test.** List every quick level of all modules except the last, at most 14. Allowed types: `multiple-choice`, `multi-select`, `predict-output`, `fill-blanks`, `matching`, `ordering`.
13. **Assumptions.** Everything that you decided because the brief did not say it.

## Format

This example is shortened to one item per list. Yours has all of them. Do not copy its topic.

- `visual` is one of `picture`, `scene`, `python-trace`, `sql-steps`, `dsa`, `walkthrough`, `lab`, `explore`, `compare`, `sort`, `points`, `regex`, `check`, `mermaid`, `code`.
- `type` is one of the hands-on types `code-editor`, `debugging`, `sql-query`, `regex`, `tdd`, `practical-task`, `project-step`, or one of the quick types `multiple-choice`, `multi-select`, `predict-output`, `fill-blanks`, `matching`, `ordering`, `short-answer`.
- `runtimes` lists `python`, `sql` and `c` if the course uses them, or is empty: `[]`.

```json blueprint
{
  "format": "kgpractica-blueprint-v1",
  "course": {
    "id": "home-energy",
    "title": "Read Your Home's Energy Use",
    "description": "Analyse a month of meter readings with Python.",
    "subject": "Data analysis",
    "language": "en",
    "audience": "First-year students who have written a few lines of Python",
    "outcome": "Turn raw meter readings into a short report that names the most costly device.",
    "style": "project",
    "runtimes": ["python"],
    "packages": []
  },
  "skills": [{ "id": "read-data", "title": "I can turn a line of text into numbers" }],
  "project": {
    "id": "energy-report",
    "title": "Energy Report",
    "summary": "A program that reads meter readings and prints what each device costs.",
    "language": "python",
    "entry": "main.py",
    "steps": [
      {
        "step": 1,
        "module": "m1-readings",
        "title": "Print one reading",
        "result": "Running it prints: Fan 1.2 kWh"
      }
    ]
  },
  "modules": [
    {
      "id": "m1-readings",
      "title": "Read the meter",
      "order": 1,
      "minutes": 60,
      "difficulty": "beginner",
      "prerequisites": [],
      "skills": ["read-data"],
      "objectives": ["Split a line of text into its parts"],
      "situation": "The hostel's electricity bill doubled and the warden wants to know why.",
      "sections": [
        {
          "title": "A reading is just text",
          "idea": "Data arrives as text, so 12 is not yet a number",
          "visual": "picture",
          "student_does": "Moves the join of two number cards and sees 1 and 2 become 12, not 3",
          "introduces": ["text", "int()"]
        }
      ],
      "levels": [
        {
          "activity": "m1-predict-join",
          "type": "predict-output",
          "skill": "read-data",
          "rating": 900,
          "idea": "Two readings are joined because they are text"
        }
      ],
      "lab": "m1-predict-join",
      "checkpoint": [
        {
          "activity": "m1-check-units",
          "type": "debugging",
          "skill": "read-data",
          "idea": "Repair code that joins two prices instead of adding them"
        }
      ]
    }
  ],
  "placement": [{ "module": "m1-readings", "activity": "m1-predict-join" }],
  "syllabus": [{ "topic": "String handling", "module": "m1-readings" }],
  "assumptions": ["The brief gave no hours, so I planned 6."]
}
```

## Final check

Answer each question with yes before you stop.

- [ ] Is every topic of the lesson plan listed under `syllabus`?
- [ ] Does every module have 8 to 12 levels, and 6 to 10 checkpoint tasks?
- [ ] Are at least two thirds of each module's levels hands-on?
- [ ] Does every skill have at least 3 levels and 1 checkpoint task?
- [ ] Is every task ID used only once in the whole file, apart from `lab` and `placement`?
- [ ] Is no checkpoint task a `project-step`?
- [ ] Does every module start with a `picture`, and have a second one?
- [ ] Are the project steps numbered 1, 2, 3… without a gap, and is each also a level?
- [ ] Does every section have `introduces`, and is nothing introduced twice in the course?
- [ ] Is everything that a level needs introduced in its module or earlier?
- [ ] Do the minutes add up to about the hours in the brief?
- [ ] Is nothing left from the example above?

Then stop. The teacher reads the outline and approves it.
