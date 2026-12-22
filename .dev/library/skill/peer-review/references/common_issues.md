# Kinds of issue

Cut from claude-scientific-writer's guide, by way of the old paper_writing_space, to papers of ML, CV
and robotics. What to look for, beside the axes of `concerns.md`; numbers, spread and code are in
`statistical_reproducibility.md`. A possible issue becomes a concern only where it matters to this
paper and has a place in it; how a concern is written is in `concerns.md` and only there.

Keep four things apart: **not reported** (it cannot be judged from what is there), **a possible
problem** (the method as told may not answer the question), **a shown inconsistency** (two places
contradict each other), and **a doubt about integrity** (said neutrally, with the place, to master
and nobody else). A thing that is not reported is asked for; it is no sign of bad work.

## Claim against evidence

- A cause is claimed where only an association or a gain is shown; a mechanism where only a
  prediction is shown.
- A claim goes past what was tested: data sets, sensors, sizes, lighting, robots, simulation against
  the real world.
- "No effect" or "equivalent" from a difference that is not significant or not precise.
- The abstract or conclusion leaves out a loss, a spread, a failure or a result against it.
- An exploratory result is told as planned.
- A claim of novelty is broader than the search behind it (`literature-search`).

What settles it: smaller wording, the uncertainty, the label "exploratory", the missing analysis, or
the reason the step holds.

## Question, design and unit

- The task, the input, the comparison, the metric and the claim are about the same thing from the
  introduction to the conclusion.
- What counts as one independent sample is said: frames of one video, views of one scene, patches of
  one image and runs of one seed are not independent. The analysis follows it, and paired results
  are compared as pairs.
- How data was chosen and excluded, by which rule, before or after the results were seen.
- Where people judge or annotate: who, how many, what they knew of the methods, how they agreed.
- On a robot: how many trials, how they were reset, who decided what a success is, which trials were
  left out, and whether the methods ran interleaved or on different days.

## Comparison and evaluation of a learned model

- Training, tuning and test are apart; nothing of the test set chose a setting, a checkpoint or a
  prompt. Near duplicates, the same scene, subject or place on both sides are leakage, and so is
  preprocessing fitted on all data, or pretraining on the benchmark.
- Baselines are strong and recent, with the same data, backbone, input, compute and tuning effort.
  No oracle input that they lack.
- Their numbers are run by the authors, or taken from a paper under the same protocol, and it is
  said which.
- The metric measures what is claimed; its definition, code and version are named.
- Calibration, where a probability is used; cost and latency, where speed is claimed, on named
  hardware.
- A second data set, or a shift, stands behind a claim of generality; the model is not refitted there.
- Each ablation changes one thing. A part's own tuning is not what the ablation shows.
- Failure cases are shown, and were not chosen to look harmless.

## Figures, tables and images

- Axes, units, scales, legends, error bars and n are named; a cut axis is marked.
- Text, tables, figures and appendix agree.
- A qualitative example is said to be typical, best or random, and the choice is the same for all
  methods.
- Processing of an image is disclosed: crop, gain, tone mapping, interpolation. An image made by a
  model is not shown as a photo or a measurement.
- A likeness or a repeat between two images is noted by place, with no accusation; a low-resolution
  render shows nothing.

## People, privacy, harm

- Consent and review where people took part or are seen; privacy and licence of the data.
- Dual use, safety of a robot's motion, and surveillance, where they apply.
- Funding and conflicts; earlier or overlapping publication of the same results.

## Citations

- Each claim that something rests on has a source that supports it (`citation-management`).
- The primary source, the published version, no retracted work.
- Work that contradicts the paper is there and told fairly.

## What is asked for

A new experiment is asked for only where an existing central claim needs it. Often it is enough to
narrow a claim, name a limit, give a missing detail or share what exists.
