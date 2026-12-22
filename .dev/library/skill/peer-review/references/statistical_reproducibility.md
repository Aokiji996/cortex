# Numbers, spread and code

Cut from claude-scientific-writer's guide, by way of the old paper_writing_space, to papers of ML, CV
and robotics. A method is not rejected because another is more familiar: name the assumption, the
error or the reading at stake.

## 1. What is estimated

Write down: the unit, the population it stands for (scenes, tasks, seeds), the comparison, the
metric and the quantity claimed (a mean gain, a success rate, a rank). Then trace whether data,
analysis, result and claim are about that one quantity.

## 2. How the numbers came about

- Nesting and dependence: frames in videos, views in scenes, trials in sessions, seeds in settings.
  Many samples of one scene are not many scenes.
- What was planned and what came later.
- If it cannot be reconstructed, the missing detail is asked for; it is not called invalid.

## 3. Every denominator

Data sets and samples from collected to used: exclusions before and after training, runs that failed
or diverged, missing values and their reasons. The same totals in abstract, text, figure, table and
appendix. Report a mismatch with both places; do not guess why.

## 4. The analysis

- It follows the pairing, the dependence and the scale of the metric.
- The report says the test's inputs, its form, the uncertainty method and the software with its
  version; a test's name is not enough.
- Assumptions are named where they matter, with what depends on them. "Check normality" is no point.
- Exclusions, clipping and the handling of outliers follow a rule; where the conclusion hangs on
  one, the result without it is shown.

## 5. The estimate and how it is read

- The size of a gain with its unit, its spread and n; absolute beside relative.
- SD, SEM and interval are told apart. No more digits than the seeds support.
- A p value is the fit of data to a model. It is no size, no importance and no probability that a
  hypothesis holds. One effect significant and another not is no difference between them.
- Within-group tests show no difference between groups: a claim on a subgroup needs the interaction.
- Power computed from the observed effect adds nothing: look at the estimate and its spread.

## 6. How many runs

No fixed number is enough for all. The spread of seeds against the claimed gain decides, and whether
seeds varied the initialization, the data order, the split or all. A single run is said to be one.

## 7. Many comparisons

Name the family first: methods, data sets, metrics, subsets, checkpoints. Several answers are right:
a correction, a hierarchy, labelling as exploratory, or weight on sizes and spread. What is not: the
best of many shown alone. The best of `k` tries per method is compared at the same `k`.

## 8. Missing values

Their amount per method and data set, with the reasons: a crash, a time limit, a metric that does not
apply. Leaving them out favours the method that fails; the rule is said and its effect shown.

## 9. Claims of a cause

Which comparison would show it, what differs between its two sides besides the cause, what else fits,
and which check was made: an ablation of one thing, a negative control, another condition.

## 10. Reproduction

- Data: name, version, link, licence, splits, the steps from raw to used.
- Code: the commit, dependencies with versions, hardware that matters, seeds and what stays
  nondeterministic, the configuration and checkpoint of each table, the order to run in.
- Prompts and the versions of models used as tools.
- What cannot be shared is said with its reason and how to ask. No request breaks consent or a licence.
- A code release does not show that it made the numbers; a record of the run does.
- "Reproduced" is said only of what was run: inputs, environment, commands, outputs, deviations. A
  read through the files is no reproduction.

## When it is beyond the reviewer

Say which claim hangs on a method the reviewer does not command, and what knowledge it needs, to
master. No score stands in for the doubt.
