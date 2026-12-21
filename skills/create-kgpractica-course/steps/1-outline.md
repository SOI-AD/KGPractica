# Step 1: the outline

Read `authoring/brief.md`. Write `authoring/blueprint.json` and nothing else. Its schema is `references/blueprint.schema.json`.

## Think in this order

1. **Outcome.** One thing a student can do at the end that they cannot do now. It must be something you can watch them do.
2. **Skills.** 6 to 12 sentences that start with "I can". Together they make up the outcome.
3. **Style.** `project` unless the topics do not build on each other. Then `topics`, with a small project or a final lab.
4. **Project.** What exists after each step, starting from an empty folder. Every step leaves something that works and that the student can see.
5. **Modules.** Usually 4 to 8, each 50 to 90 minutes. A module may only use ideas from earlier modules. The last one combines everything.
6. **Coverage.** Put every topic of the teacher's syllabus under `syllabus` with its module. If you leave one out, give the reason.
7. **Each module.** Up to 3 skills, one real situation, 5 to 9 lesson sections, 8 to 12 levels, one lab, 6 to 10 checkpoint questions. Follow `guide/teaching.md`.
8. **Placement test.** 12 to 14 quick levels from across the course, two or more per early module.

## Check before you answer

- Every skill has at least 3 levels and 1 checkpoint question.
- At least two thirds of each module's levels are hands-on: `code-editor`, `debugging`, `sql-query`, `regex`, `tdd`, `practical-task` or `project-step`.
- No checkpoint activity is also a level, and none is a `project-step`.
- Every section says what the student does in it. "Reads" does not count.
- The hours add up to what the teacher asked for.

## Format

Lists are shortened here. Yours are complete.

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
      { "step": 1, "module": "m1-readings", "title": "Print one reading", "result": "Running it prints: Fan 1.2 kWh" }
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
          "visual": "sort",
          "student_does": "Sorts values into text and numbers"
        }
      ],
      "levels": [
        { "activity": "m1-split-line", "type": "code-editor", "skill": "read-data", "rating": 1100, "idea": "Return the device name from one line" }
      ],
      "lab": "m1-split-line",
      "checkpoint": [
        { "activity": "m1-check-units", "type": "debugging", "skill": "read-data", "idea": "Fix code that adds two readings as text" }
      ]
    }
  ],
  "placement": [{ "module": "m1-readings", "activity": "m1-split-line" }],
  "syllabus": [{ "topic": "String handling", "module": "m1-readings" }],
  "assumptions": ["The brief gave no hours, so I planned 6."]
}
```
