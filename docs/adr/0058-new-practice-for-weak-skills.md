# 0058 · New practice for weak skills

**Proposed** for 0.8.0. Not approved and not built. If accepted, it changes ADR-0036 (no exercise is generated) and the roadmap's exclusion of generated debugging exercises, and adds a network use to `AGENTS.md`.

KGPractica already finds the skills a student misses and suggests up to four exercises of the course. When those are used up, there is nothing new to practise.

## What the student sees

1. In My skills and on Home, a weak skill has the button **Make new practice**. It is always the student's choice.
2. The first time, the app says what is sent and to whom, and asks for the student's own Gemini key.
3. About a minute later there are three new exercises on this skill, from easier to harder. Each one is marked "Made by AI".
4. They work like the course's exercises: hints, tests and an explanation. They stay available offline.
5. **Something is wrong with this exercise** hides it.

## How an exercise is made

- One request asks for three exercises, to stay within a free key's limits.
- Kinds: `code-editor`, `debugging`, `sql-query` and `predict-output`. KGPractica can try all of them by running code. Other kinds have no such proof and are not made.
- The answer is data. It has to pass the schema, its solution has to pass its own tests in the sandbox (ADR-0015, ADR-0051), and its starter has to fail. What does not pass is thrown away. One retry, then the app says so.
- It may use only what the course has taught up to the student's place (ADR-0057).

## What is sent

- Sent: the skill, the course's exercises that the student missed, the names of the failed tests, and the words taught so far.
- Never sent: the student's name, account, code, answers or marks, and never a checkpoint question.

## What does not change

- Marks, checkpoints, unlocking and the course's path. Checkpoints use only the course's own questions.
- No XP, because nobody has checked how hard these exercises are.
- A weak skill is cleared only by the course's own exercises. AI practice is counted separately.
- Without a key or internet, the suggestions work as today.
- No new practice can be made while a checkpoint is open.

## Storage

New tables in SQLite by a forward-only migration. Nothing goes into `submissions/` in the first version, so the teacher does not see it yet. Showing teachers a count per skill needs a new submission format and a privacy decision of its own.

## Order of work

1. Make and try exercises for one skill, tested with stored answers and then with a real free key on both of the trainer's courses.
2. The student's screens, the key and the consent.
3. The report button, limits and offline behaviour, and a trial with a few students.
4. The teacher's view, after its own decision.

## Limits and open questions

- Passing its own tests shows that an exercise can be solved. It does not show that it is clear or teaches well. The trial has to show that.
- Before building: check the age rule and the data rules of Google's free keys for students.
- Courses without code (ADR-0042, plan B) get no new practice in this version.
