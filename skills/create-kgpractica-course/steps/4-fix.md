# Step 4: fix what the check found

You get a report from the validator, the quality check, or a run of the solutions.

1. Fix every **error** and **must fix**. Then take care of the **advice**, unless the teacher chose otherwise.
2. Return only the files you changed, each one whole.
3. Fix the cause. Do not delete a task, a test or a visual to silence a message.
4. When you add, rename or remove something, update every file that names it.

| Message | What to do |
|---|---|
| `schema_violation` | Compare with the format in the guide. Often a misspelled, missing or extra field. |
| `unknown_reference`, `file_missing` | The name differs between two files, or the file was never written. |
| `feature_undeclared`, `feature_unused` | Correct `required_features` in `manifest.json`. |
| `duplicate_id` | Give the newer one its own ID and update its references. |
| `inconsistent_activity` | An answer names an option, blank or item that does not exist. |
| `unclosed_block`, `invalid_directive` | A `:::` block needs its own closing `:::` line. |
| `invalid_path` | Use letters, digits, `.`, `_`, `-` and `/`. No spaces. |
| Checkpoint repeats levels | Write new questions. Do not just rename the old ones. |
| Section too long | Split it at the second idea, or turn text into a panel. |
| Nothing to try in a section | Add a panel, a trace, a diagram to step through or code to run. |
| Few hands-on levels | Turn a quiz level into one where the student writes or repairs something. |
| Solution fails a test | Work out which one is wrong by reasoning about the task, then fix that one. |
| Starter already passes | Take the key part out of the starter, or add a test that needs it. |
