# 0057 · Teach once, before it is needed

Accepted. Adds to ADR-0042 (outline) and ADR-0039 (course check).

An AI writes one module at a time. It explained "pixel" and "frame" again in later modules, because it did not know what was already taught. It also wrote tasks before the lesson, with words such as "principal point" that nothing had explained.

## Decision

- Each lesson section of an outline has an optional list `introduces`: the words, formulas and techniques it explains for the first time. An outline that introduces something twice is refused. The list is optional, so older outlines stay valid.
- For a module's step, the app tells the AI which words earlier modules explained. It takes them from `introduces` and from the words in bold in the lessons, so it also works for older courses.
- The instructions say: tasks use only what is introduced by then, the lesson covers everything the tasks need, and a learn card shows the technique before the hands-on level.
- A teacher can ask for the same change in all modules. Each finished module gets the request in turn, may stay as it is, and trying again goes on after the last finished one.
- The course check gives two kinds of advice: `explained_twice` (the same word in bold in two lessons) and `no_card_before_project` (a project step without a learn card).

## Limits

- The app does not look for words that are used too early. We tried it on two real courses, and it mostly reported everyday words such as "edge" and "when". The instructions and the teacher cover that part.
- `explained_twice` sees only words in bold.
