# Discussion

For a paper whose discussion is a section of its own, as in a journal, or the closing part of the
experiments, as in a conference paper. Written from a guide for the Discussion in the old
paper_writing_space and the check of a claim in its scientific-critical-thinking.

## What it does

1. **Anchor:** the main advance in one bounded sentence. One number is enough; do not retell the results.
2. **Position:** how it stands to the earlier work: it confirms, extends, limits or contradicts it. Say
   the relation, not a list of citations.
3. **Interpret:** what the findings together make newly supportable. Name the credible other
   explanation before the preferred one.
4. **Bound:** where the claim stops, what that changes, and what remains.
5. **Next:** the one experiment that would decide an open question, not a list.

It goes from the findings outward, and does not repeat a number that the results already hold.

## The check of a claim

For each claim of the paper, from the abstract on:

- What kind is it: describing, associating, or causal? Is it stated as strongly as it is shown?
- Is the evidence direct, and enough for that strength? What else could explain it?
- Does it go past what was tested: data sets, sensors, sizes, seeds?
- Are results against it, and earlier work against it, named?

| Evidence | Verbs |
|---|---|
| The design tests it directly | shows, establishes, demonstrates |
| Supported, others possible | supports, indicates, suggests, is consistent with |
| Plausible | may, could, raises the possibility |

Before a causal verb, name the design that allows it, such as an ablation that changes one thing.

## Limitations

They stand once: in a section of their own, at the end of the discussion, or in the conclusion, as
the venue asks. Look for four kinds:

| Kind | The question |
|---|---|
| Method | When does it fail, and what does it assume? |
| Experiment | What was not tested: data, sensors, sizes, real hardware? |
| Scope | What was left out on purpose? |
| Cost | What does it need: compute, memory, time, labels? |

Each one says: the claim it touches, the condition not tested, what follows for the claim, what
stays supported. A general list of limitations says nothing.

- General: `Our method may not generalize to all scenes.`
- Specific: `[name] assumes a static camera during the first second. With a moving start, pose error
  grows by [x] (Table 5), so our claim on initialization holds for static starts only; tracking
  after it is not affected.`
