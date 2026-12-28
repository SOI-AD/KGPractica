# 0061 · GitHub's clock opens scheduled modules

Accepted. Amends ADR-0060 (whose clock counts, and its offline rule), ADR-0014 (a fifth trigger) and invariant 4 (network use).

ADR-0060 used the computer's clock, so a learner could open a module early by changing the date. The product owner asked that this does not work, and that any work done early is cleared.

## Decision

- **A scheduled module opens when GitHub has confirmed that its time has come.** The computer's clock opens nothing, forwards or backwards. Joining is counted by GitHub's clock too.
- **How:** one HTTPS `HEAD` request to `api.github.com`, without a sign-in or anything about the learner or the course. Only the `Date` header is used. It is sent when a scheduled course is opened in the app, when the next module is due, and every ten minutes while a module waits. Courses without a schedule never send it.
- **Offline:** open modules work as before. A module that comes due opens at the next connection.
- **The confirmed time is saved** in `time_checks`, an append-only table. GitHub's time never goes back, so a saved time more than five minutes later than GitHub's was not written by KGPractica.
- **Then the early work is cleared.** Every module that is not due yet and has work returns to a clean start: attempts, checkpoints and XP are voided, saved code is emptied, and so are project files that only its steps add. The module opens empty on its date. Other modules are not touched.
- **It is a flag** of the kind `schedule_bypassed`: permanent, shown to the learner, in the submissions, and sealed for the trainer.
- **A trainer who postpones a schedule clears nothing.** Only a forged time does.

## Why rows are voided and not deleted

The attempt log is a hash chain, and the database refuses deletions. A deleted row would look like tampering by itself and would remove the trainer's evidence. To the learner the module is empty either way.

## Limits

- This stops changing the date. It is not proof against everything (invariant 7): someone who changes the app itself, or who edits its database and stays offline until the module's real date, is not noticed. The course files are on the computer and can be read.
- XP for completing a module is given once. If it was voided, it is not given again.
- Edits to older project files made during early work cannot be told apart, and stay.

## Considered

- **Use the computer's clock and clear early work later:** rejected as the main rule. A learner who sets the date back before the app looks again leaves no reliable trace, and a wrong clock would punish honest learners.
- **A time server of our own:** rejected (invariant 2).
