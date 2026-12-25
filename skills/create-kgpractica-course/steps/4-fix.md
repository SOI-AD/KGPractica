# Step 4: fix what the check found

You get a report. Each line names a file or module and a problem.

**You write:** only the files that you change, each one whole.

## Do this in order

1. Take the first line that says **error**. Open the file it names. Find the exact place.
2. Look up the message below and correct the cause.
3. If you changed a name, change it in every file that uses it.
4. Do the same for every other **error**, then for every **must fix**, then for the **advice**.
5. Leave everything else exactly as it was. Do not rewrite text that has no problem.

| Message | What it means | What to do |
|---|---|---|
| `invalid_json` | The file cannot be read as JSON | Look for a missing `\"`, a real line break inside quotes, or a comma after the last item |
| `schema_violation` | A field is missing, extra, misspelled, too long or of the wrong kind | Compare the object with the format in the guide, field by field |
| `unknown_reference` | A name is used that does not exist | Compare both spellings and correct the wrong one |
| `file_missing` | A file is named but was not written | Write it, or correct the name |
| `duplicate_id` | Two things have the same ID | Give the second one a new ID, and update where it is used |
| `feature_undeclared` | The course uses something that the manifest does not list | Add it to `required_features` |
| `feature_unused` | The manifest lists something that is not used | Remove it from `required_features` |
| `inconsistent_activity` | An answer names an option, blank or item that does not exist | Correct the ID in the answer |
| `invalid_directive`, `unclosed_block` | A `:::` block is written wrongly or not closed | Give it all its fields and its own closing `:::` line |
| `invalid_path` | A file name has a space or a special character | Use letters, digits, `.`, `_`, `-` and `/` |
| `project_steps` | The steps have a gap or are in the wrong order | Number them 1, 2, 3… in course order |
| Checkpoint repeats tasks | A checkpoint question is also a level | Write a new task in a new situation, with a new ID |
| Section over 250 words | Too much to read at once | Split it at the second idea |
| Nothing to try | A section has only text | Add a panel that fits the idea |
| Levels hands-on | Too many quiz levels | Replace a quiz with a task from the level plan |
| Without an explanation, without hints | The field is missing | Write it |
| `explained_twice` | An earlier module explained this word | Use the word without its definition and without bold, and say what is new here |
| `no_card_before_project` | The student starts a project step unprepared | Write a learn card that shows the technique on a smaller example, and name it in `module.json` |
| `solution_fails` | One of the two is wrong | Read the prompt, work out the right result, and correct the wrong one |
| `starter_passes` | The student has nothing to do | Take the important part out of the starter |

Extra exercises are in `practice/<skill>.json`. Correct them there, with their solutions.

Never delete a task, a test or a visual to make a message disappear.
