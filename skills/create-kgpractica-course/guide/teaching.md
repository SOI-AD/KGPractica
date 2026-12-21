# How a good module works

Students learn by doing. Text is short, and every screen gives them something to try.

## Rhythm of the levels

8 to 12 levels, from much help to none:

1. **See it.** A quick question about the situation. The first level always has a `story`.
2. **Predict it.** What will this print, or what happens next?
3. **Fill it in.** Complete the key part.
4. **Fix it.** Repair a realistic mistake.
5. **Write it.** From a short starter.
6. **Use it in the project.** A project step.
7. **Do the lab.** One longer task from a real situation, with fewer instructions.
8. **Mix it.** A task that also needs an earlier module.

Steps 4 to 7 may repeat with new ideas. At least two thirds of the levels are hands-on, so use at most 3 or 4 quiz levels, and only one idea in each. Do not put two levels of the same type next to each other more than once.

**Difficulty** (`practice_rating`): see and predict 800 to 1000, fill in and fix 1000 to 1200, write 1200 to 1500, lab and mixed 1500 to 1800. Raise it by about 200 in later modules.

## The situation

Pick one that the students know and that needs today's idea: a queue at the canteen, bus timings, a hostel bill, a small shop. Use it for the whole module. Names and numbers should look real, but must be invented.

## Hints and explanations

Every task has 2 to 3 hints, in this order:

1. Where to look, or a question to ask yourself.
2. The idea or the function to use.
3. Almost the answer, with the last part missing.

Every task has an `explanation`: why the answer is right, and why the most common wrong answer is wrong. Two to four sentences. For choice questions, give each option its own `explanation` too.

## Test messages

A failed test should tell the student what to fix. Name the test after what it checks ("An empty list gives 0"). In a Python `check`, give a message: `assert total([]) == 0, "total([]) should be 0, but it gave " + repr(total([]))`.

## The checkpoint

- 6 to 10 tasks that the student has not seen, at least 2 of them hands-on.
- The same skills in a different situation, at the level of the later levels.
- 60% to pass, unlimited attempts, shuffled, and timed at about 2 minutes per quick question and 5 to 8 per hands-on task.
- Never a project step. Avoid `short-answer` and `practical-task` here when a task can be marked automatically, because students mark those two themselves.

## Wrong answers worth using

Good wrong options and bugs come from real mistakes: off by one, `=` for `==`, text added instead of numbers, a condition the wrong way round, a missing `WHERE`. Never use silly options, "all of the above" or trick wording. Keep the options about equally long.

## Language

- Short sentences and everyday words. Speak to the student as "you".
- Explain a new word in the sentence where it first appears.
- One idea per paragraph.
- No jokes that need a certain culture, no "simply" or "obviously".
- Say what to do, then why.
