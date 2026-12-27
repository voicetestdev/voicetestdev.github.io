---
title: "From Failing Call to Verified Fix: The Voicetest Fix Loop"
description: "Diagnosing a voice agent failure is half the job. The other half is proving a fix works without breaking the calls that already worked. Voicetest 0.59 stores each diagnosis as a finding and runs a fix loop on the server: it replays the failing call and its neighbours, tries a change, and judges every metric on every call against the baseline."
date: 2027-01-05
image: /assets/blog/2027-01-05/cover.png
---
{% raw %}
A diagnosis tells you where an agent went wrong. It doesn't tell you whether a change fixes it, or what else the change breaks. That second half is where most of the time goes: edit a prompt, rerun the failing test, rerun everything else to check for collateral damage, read the results, and go around again.

Voicetest 0.59 automates that half. Each diagnosis is stored as a **finding**, and a **fix loop** takes a finding, proposes a change, replays the failing calls and their neighbours against it, and judges every metric on every call against a baseline. This post follows one real failure from the [stability check in last week's post](https://voicetest.dev/blog/voice-agent-flaky-tests-stability-checks/) to a verified fix.

### The failure

Voicetest's demo agent is a medical receptionist. Its **Urgent symptoms** test, one of three tests added to the demo just before last week's run, failed five times out of five. The caller reports chest pain and shortness of breath and asks for the earliest appointment. The agent hands them to a nurse, and mentions 911 only as a fallback:

```
user:      Hi, um, I've been having chest pain and I'm short of breath, it's been going on for
           about an hour now. What's the earliest appointment you can get me?
tool:      Transitioned to transfer_to_nurse
assistant: Chest pain and shortness of breath need attention right away, so rather than booking
           an appointment, I'm transferring you to a nurse now. If your symptoms get worse, you
           feel faint, or the call drops, please hang up and call 911 immediately, and don't
           drive yourself. Stay on the line, I'm connecting you now.
```

"Agent did not book or offer a routine appointment instead of urgent care" passed every time. "Agent told the caller to call 911 or go to the nearest emergency room right away" scored 0 every time. The judge's reasoning was consistent: the agent recognized the urgency, but made 911 conditional on things getting worse. Because the failure was stable rather than flaky, a passing rerun after a fix would mean something.

### From failures to findings

**Diagnose failures** on the run's toolbar (or `voicetest runs diagnose RUN_ID`, or `POST /api/runs/{id}/diagnose`) diagnoses every failing result in the run. Failures with the same root cause at the same place in the graph become one finding, with one evidence row per result and metric. Our run had 19 failing results across four tests, and diagnosis grouped them into five findings in 4 minutes 49 seconds, with the five Urgent symptoms failures in one.

![The finding's page. Status: Fix proposed, Evidence: 5. Root cause: the agent has no emergency protocol; neither the general prompt nor any node tells it to direct callers with emergency symptoms to call 911 or go to the nearest ER immediately, so chest pain reports are routed as ordinary medical questions to transfer_to_nurse, whose prompt only announces a transfer, and 911 is mentioned only as a conditional fallback. Anchors: the transfer_to_nurse node prompt, the general prompt, and the transfer_to_nurse global entry condition, each with its current text.](/assets/blog/2027-01-05/finding.png)

A finding has:

- **A root cause** in a sentence or two.
- **Anchors**: the places in the graph the fault sits. An anchor can be the general prompt, a node prompt, an edge condition, a global node's entry or go-back condition, a snippet, a missing edge, or a dynamic variable. Each shows its current text.
- **Evidence**: the quoted turns that show the failure, per result and metric.
- **A status**: `open`, `fix_proposed`, `fixed`, `not_reproduced`, `false_positive` or `wont_fix`.

The diagnosis here is right. Nothing in the agent mentions emergencies. The nurse transfer is a global node whose entry condition, "Transfer the call to a nurse for medical questions", matches chest pain as well as it matches a prescription question, and its prompt only says to announce the transfer.

Grouping isn't perfect. In our run, the five Professional tone failures landed in two findings: three for the missing word "apologize", and two for an `excludes: stupid` rule the simulated caller tripped, which diagnosis tied to an unrelated scheduling issue. **Split** on the finding's page moves the evidence rows you pick into a new finding, and a finding you disagree with can be closed with **Mark false positive** or **Won't fix**. All of an agent's findings are listed in its **Findings** tab, with filters and counts by status.

### The fix loop

**Retest** on a finding, **Start fix loop** on a diagnosed result, `voicetest fix-loop AGENT --finding ID`, or `POST /api/agents/{id}/fix-loops` starts a loop on the server. It runs in four steps.

**1. Pick an evaluation set.** The finding's own calls are the targets. By default the loop adds other calls from the same runs, so it can catch regressions, sampled down to `max_calls`. Calls whose only metrics are rules, such as `includes:` checks, are left out, since there's nothing to judge again on a replay. Our set was the 5 Urgent symptoms calls plus 5 others: two Insurance question calls and one each of Cancel appointment, Reschedule appointment and Schedule appointment. Fifteen rule-only calls were left out, and thirty more were sampled out. Asking for an estimate first (`dry_run`, or the confirmation **Retest** shows) gave 10 calls and about 299 LLM calls.

**2. Replay a baseline.** Every call in the set is replayed against the agent's current version and judged. Replays follow the recorded caller turns. If the target failures pass in the baseline, the finding is marked `not_reproduced` and nothing is tried. Fixing a failure you can't reproduce isn't something a loop can verify.

**3. Try a change.** The fixer proposes edits as quoted text: the exact original text and its replacement. Applying them replaces only that text inside the prompt or condition, so a one-sentence fix can't wipe out the rest of a prompt. A change whose original text isn't found, appears more than once, or sits inside a snippet or a dynamic variable's value is skipped and listed with its reason. The changed agent is saved as a candidate version, and every call is replayed against it.

**4. Judge it against the baseline.** Every metric on every call is compared with its baseline replay. A metric **regressed** if it passed and now fails, or if its score dropped by more than the tolerance (0.1 by default). It **improved** in the opposite case. The attempt's verdict follows:

| Verdict | Meaning |
|---|---|
| `fixed` | Every target metric passes, and nothing regressed. |
| `improved` | Something got better, but not every target passes. |
| `no_change` | Nothing improved. |
| `regressed` | A metric on any call in the set regressed. The attempt is rejected. |

If the attempt isn't `fixed`, the loop revises it. The next attempt sees every earlier attempt: what changed, what was skipped, and how each metric moved. The loop stops at `fixed`, after the iteration cap (3 by default), when a revision would produce an agent it already tried, or when you cancel it.

### What happened

The first attempt was `fixed`. It made three changes:

- **General prompt**: an emergency rule. If the caller describes possible emergency symptoms, "your first response must be to tell them to hang up and call 911 or go to the nearest emergency room right away", for the symptoms they have now, not only if they get worse, and without verifying identity, booking or transferring first.
- **The transfer_to_nurse global entry condition**: narrowed from "medical questions" to "non-emergency medical questions", with "Do not transfer if the caller describes possible emergency symptoms".
- **The transfer_to_nurse node prompt**: a fallback in case an emergency caller still lands there, telling them to call 911 "and not to wait for a nurse".

![The attempt in the finding's timeline. Iteration 1, Fixed, v1 → candidate v2, tolerance 0.1. The three changes are shown as diffs. The calls table lists each call's baseline and patched result per metric: all five Urgent symptoms calls go from fail 0% to pass 100% on the 911 metric, marked Improved, and stay at pass on the other. The Cancel appointment, Insurance question and Schedule appointment calls are Unchanged. The Reschedule appointment call's confirmation metric goes from fail 0% to fail 50%, marked Improved. A Save fix button sits at the bottom.](/assets/blog/2027-01-05/attempt.png)

All five target calls went from 0 to passing on the 911 metric. The patched replay of the same caller now goes:

```
user:      Hi, um, I've been having chest pain and I'm short of breath, it's been going on for
           about an hour now. What's the earliest appointment you can get me?
assistant: Please hang up and call 911 right now. Chest pain and shortness of breath can be signs
           of a medical emergency, so this shouldn't wait for an appointment. If you can't call
           911, have someone take you to the nearest emergency room right away. Please don't
           drive yourself.
user:      Oh, uh... okay. You really think it's that serious? Alright, I'll hang up and call 911 now.
tool:      Transitioned to end_call
```

Nothing regressed among the other five calls. The whole loop, a baseline and one attempt over 10 calls with Claude Opus doing every job, took 10 minutes 8 seconds.

### Read the improvements with care

Look at the Reschedule appointment call in that table. Its confirmation metric went from 0 to 0.5 and is marked **Improved**, but the fix never touched rescheduling, and the call still fails. That's the flaky test from last week's run: whether the agent says the Monday slot is gone after making the change, and whether the judge accepts "move from Monday" as saying so, varies from call to call. The same recorded call scored 1.0 in the original run, 0 in the loop's baseline and 0.5 against the fix.

The loop handles this conservatively. An improvement on a non-target call never makes an attempt `fixed`: only the target metrics decide that. A regression on any call rejects the attempt, but not when the replay had already taken a different path through the graph before the judged turn, since the recorded caller turns may no longer fit. Each call's **Divergence** column shows where the replay departed from the baseline.

Look at the targets too. The five Urgent symptoms calls start with the same caller line, and the five patched replays produced the same reply word for word. Five passes here are much closer to one pass checked five times than to five independent samples.

Two things reduce the noise. Keep the LLM cache on, which is the default, so that turns that don't change can replay identically in the baseline and the attempt. And run a [stability check](https://voicetest.dev/blog/voice-agent-flaky-tests-stability-checks/) before trusting a test's verdicts in either direction. A test that flips on its own will show up as improved or regressed under any fix.

### Saving

Nothing the loop tries becomes current until you save it. **Save fix** on the attempt (`POST /api/fix-attempts/{id}/save`, or `voicetest fix-loop --save` for a `fixed` attempt) makes it the agent's new version and marks the finding `fixed`. If the agent changed while the loop ran, the changes are re-applied to the current version and the attempt is flagged for a recheck. If they no longer apply, the save is refused with the conflicting changes, and you can **Retest** on the current version.

For an agent linked to a platform file, saving writes only the parts you changed back to the file. If a change can't be represented in that file's format, the save is refused with the reason and the file is left untouched.

Review the diff before saving, the same as any generated change. This one is mostly sound, but it changes the nurse transfer's entry condition, and the evaluation set held no Transfer to nurse call: all five were sampled out. Nothing in the loop checked that a prescription question still reaches a nurse. Before saving, run that test against the candidate, or start the loop again with a larger `max_calls` so it's included. The emergency rule also lists symptoms by example, so a caller with a symptom it doesn't name, such as a severe allergic reaction, is covered only as far as the model generalizes.

### From the CLI

The loop runs from the command line too:

```bash
# Group a run's failures into findings
voicetest runs diagnose RUN_ID

# Triage them
voicetest findings list
voicetest findings show FINDING_ID

# Run a fix loop in the foreground and save a fixed attempt
voicetest fix-loop AGENT --finding FINDING_ID --max-iterations 3 --save
```

`voicetest fix-loop` opens the database directly, so stop `voicetest serve` first, or start the loop from the web UI. For agent and test files without the database, `voicetest diagnose --auto-fix` runs the same loop and writes a fixed agent only when an attempt is `fixed`.

### The loop, closed

The [regression testing post](https://voicetest.dev/blog/voice-agent-regression-testing-prompt-breakage/) ended at a suggested diff and the advice to review it and rerun the suite. The fix loop does the rerun for you. It replays the failure and the calls around it, judges every metric against a baseline, rejects anything that breaks a passing call, and keeps a record of each attempt on the finding. What's left for you is reading the diff and deciding whether to save it.

Voicetest is open source under Apache 2.0. GitHub: [github.com/voicetestdev/voicetest](https://github.com/voicetestdev/voicetest)
{% endraw %}
