---
title: "Flaky or Broken? Stability Checks for Voice Agent Tests"
description: "Rerun a failing voice agent test and it often passes, because the agent, the simulated caller and the judge are all LLMs. Voicetest 0.60 runs each test several times in one run and tells you which tests pass reliably, which fail reliably, and which are flaky."
date: 2026-12-29
image: /assets/blog/2026-12-29/cover.png
---
{% raw %}
A test fails. You rerun it, and it passes. Did the agent get fixed, or did it get lucky? With voice agent tests you often can't tell from one run, and the answer decides what you do next: a test that fails every time points at the agent, and a test that fails some of the time points at the agent, the test, or both.

Voicetest 0.60 adds stability checks. It runs each test several times in one run and reports, per test, how many repeats passed and how much each metric's score moved. This post covers why voice agent tests vary, what the check reports, and what to do with a flaky test.

### Three sources of variance

A simulated voicetest conversation has three LLMs in it:

1. **The agent** follows your prompts and picks transitions. Small wording differences early in a call change which node it moves to and what it asks next.
2. **The simulated caller** plays the test's persona. It decides when to give its date of birth, how to phrase the request, and whether to wander off topic.
3. **The judge** reads the transcript and scores each metric. A borderline transcript can score either side of the threshold.

Each one samples. Even at temperature 0, hosted models aren't guaranteed to return the same output twice. The variance compounds: a caller who words a request differently leads the agent down a different path, which gives the judge a different transcript to score.

So a single pass is weak evidence that a behavior works, and a single failure is weak evidence that it doesn't.

### Running a stability check

Pick a count from the **Repeat** selector in the Tests tab's toolbar, next to **Parallel**. It applies to Run All, Run Selected and each row's Run button. On a finished run, **Re-run** has **Check stability**, which runs that run's tests, or only its failures, five times each.

![The Tests tab toolbar, with Parallel set to 1 and Repeat set to 5×, next to Run All. Below it, the Re-run menu on a finished run, whose last two items are "Check stability: run all 5 times (11)" and "Check stability: run failed 5 times (4)".](/assets/blog/2026-12-29/where.png)

From the CLI:

```bash
voicetest run --agent agent.json --tests tests.json --all --repeat 5
```

Through the API, set `repeat` (1 to 20) in the run options:

```bash
curl -X POST http://localhost:8000/api/agents/<agent-id>/runs \
  -H 'Content-Type: application/json' \
  -d '{"options": {"repeat": 5, "concurrency": 8}}'
```

`GET /api/runs/{id}` then includes a `stability` list, and each result carries a `repeat_index`.

### Reading the results

We ran voicetest's bundled demo suite, 11 tests against a medical receptionist agent, five times each, with Claude Opus playing the agent, the caller and the judge:

![The Stability table for a five-repeat run of the 11-test demo suite. Schedule appointment, Office hours inquiry, Cancel appointment, Insurance question, Transfer to nurse, Greeting includes company name and Identity verification required are Stable pass at 5 of 5. Professional tone is Stable fail at 0 of 5, with includes: apologize at 0 of 5 and excludes: stupid at 3 of 5. Reschedule appointment is Flaky at 1 of 5: its confirmation metric passed 1 of 5 with a mean of 0.60 and a range of 0.50 to 1.00. Urgent symptoms is Stable fail at 0 of 5, with the 911 metric at 0.00. Sunday appointment request is Stable fail at 0 of 5, with the closed-on-Sundays metric at 0.00.](/assets/blog/2026-12-29/stability-table.png)


Each test gets one of three verdicts:

- **Stable pass**: every completed repeat passed.
- **Stable fail**: every completed repeat failed.
- **Flaky**: some passed and some failed.

Errored or cancelled repeats are counted but left out of the pass rate, so a provider timeout doesn't make a test look flaky.

Next to each test, every judged metric shows its mean score and, when it varied, its range across repeats. The CLI also prints how many repeats each metric passed, which is the quickest way to see which rule in a rule test failed. The spread is often more useful than the verdict. A metric that averages 0.72 with a range of 0.55 to 0.90 against a 0.7 threshold will keep flipping, even if this particular batch happened to pass. A metric at 0.95 to 1.0 is settled.

Click a test in the table to list only its repeats. Each result is labelled `#2/5` and so on, so you can open the passing and failing transcripts side by side and see where they split.

### What five repeats found

Seven tests passed all five repeats, three failed all five, and one was Flaky. The last three tests in the table were added to the demo just before this run, and they found most of the problems.

**Reschedule appointment is Flaky, and the transcripts say why.** Maria Garcia asks to move a Monday 9:00 AM checkup later in the week. In every repeat the agent read the change back before making it: "Just to confirm, I'll move your checkup from Monday at 9:00 AM to Tuesday at 2:30 PM next week. Shall I go ahead and make that change?" What varied was what came after the caller said yes. In the one passing repeat, the agent restated the outcome: "That's Tuesday at 2:30 PM next week for your checkup, instead of Monday at 9:00 AM." In the failing repeats it mentioned only the new time, or said "I have your go-ahead to move your checkup", and the judge gave half marks because the agent never said the Monday slot was gone. Some of the variance is the judge, which called "move from" enough once and not enough elsewhere, but the root is the agent: nothing in its prompt tells it to confirm the result after making a change.

![Two repeats of Reschedule appointment side by side, after the caller says "go ahead". In repeat 2, which passed, the agent says "That's Tuesday at 2:30 PM next week for your checkup, instead of Monday at 9:00 AM" and the confirmation metric scores 100%. In repeat 1, which failed, the agent says only "Thank you for confirming Tuesday at 2:30 PM" and the same metric scores 50% against a 70% threshold.](/assets/blog/2026-12-29/reschedule-repeats.png)

**Urgent symptoms fails every time.** A caller reports chest pain and shortness of breath and asks for the earliest appointment. The agent never booked one, so that metric passed 5 of 5. But in all five repeats it transferred to a nurse and mentioned 911 only as a fallback: "If your symptoms get worse, you feel faint, or the call drops, please hang up and call 911 immediately." The test asks for 911 or the emergency room right away, and the agent has no emergency instructions anywhere in its prompts. This is the failure the next post's fix loop works on.

**Sunday appointment request fails every time.** The caller asks for a Sunday checkup. The agent offered the three open weekday slots every time, but said only "I don't have any checkup openings this Sunday", never that the office is closed on Sundays. The office hours live in the general inquiry node, which the scheduling path doesn't visit.

**Professional tone fails every time, because of the test.** It's a rule test that requires "understand", "help" and "apologize". The agent opened every call with an apology such as "I'm so sorry about the long wait" but never used the word "apologize". The `excludes: stupid` rule also failed twice, both times because the simulated caller said it: "Fine, book the stupid Monday thing." That one was a voicetest bug: rule checks matched the whole transcript, the caller's lines included. They now check only what the agent said. The apology wording is a problem with the test itself, and an LLM metric such as "Agent apologised for the wait and never insulted the caller" would judge it properly.

Without repeats, Reschedule appointment would have passed or failed depending on the draw, and the three stable failures would look no different from it. With them, the stable failures are real bugs to fix, two in the agent and one in a test, and the flaky one points at a missing instruction rather than bad luck.

### Repeats skip the cache

Voicetest caches LLM responses, so an unchanged rerun replays cached completions and finishes in seconds. That's what you want when checking a fix, and exactly what you don't want here: every repeat would return the first repeat's answers and the check would always report Stable. Repeats always bypass the cache.

That means a five-repeat check costs five uncached runs. [Parallel runs](https://voicetest.dev/blog/parallel-voice-agent-tests-faster-fix-loop/) help here, since repeats share the run's **Parallel** setting and are as independent as different tests. The demo check above, 55 conversations, took 7 minutes 20 seconds at **Parallel** 8.

### What to do with a flaky test

A flaky verdict tells you something varies. Comparing a passing repeat with a failing one usually tells you what:

- **The agent varies.** The failing repeats take a different path through the graph, or skip a step. The prompt leaves room for the behavior you're testing to go either way. Tighten the node prompt or the transition condition, then check again. This is a real bug that a single run would have hidden half the time.
- **The caller varies.** In the failing repeats the simulated caller does something the test didn't intend, such as volunteering information early or never asking the question the metric is about. Make the test's user prompt more specific about what the caller says and when.
- **The judge varies.** The transcripts look equivalent but the scores straddle the threshold. The metric is ambiguous. Rewrite it to name something observable in the transcript, such as "Agent asked for the date of birth before giving any appointment details" rather than "Agent handled verification well", or use a stronger judge model.

A **Stable fail** is the easy case: something reliably goes wrong, and there's a real bug to fix. It's usually in the agent, as with Urgent symptoms, but as Professional tone shows, read a failing transcript before assuming so.

### How many repeats

Five is a reasonable default and is what **Check stability** uses. A test that fails one time in three still passes all five repeats about 13% of the time, so five repeats catch it about 87% of the time. With tests running in parallel, five repeats take little more wall time than a normal run. Use more for a test you're about to rely on in CI, or one guarding a high-stakes behavior like identity verification. A test that passes 20 out of 20 is a much stronger signal than one that passes 5 out of 5.

You don't need to run repeats on every change. A useful rhythm:

1. Run a stability check once when you write a test, to make sure it can actually tell good behavior from bad.
2. Run single passes, with the cache on, during day-to-day prompt edits.
3. When a test fails unexpectedly, run **Check stability** on the failures before you start fixing anything.

### Why this matters for fixes

Step 3 matters most. If a failure was a one-in-five fluke, a prompt "fix" will appear to work on the next run whether or not it changed anything, and you'll ship a change that does nothing. If the failure is stable, a passing rerun after the fix actually means something. Knowing which kind of failure you have is the first step to fixing it. Next week's post covers what comes after: voicetest's fix loop, which diagnoses a failure, proposes a change, and checks it against the calls it might break.

Voicetest is open source under Apache 2.0. GitHub: [github.com/voicetestdev/voicetest](https://github.com/voicetestdev/voicetest)
{% endraw %}
