# The form of a concern

Written from the concern taxonomy of nature-reviewer and the claim check of
scientific-critical-thinking in the old paper_writing_space.

## What to look for

Go through all; mark each as it applies, does not apply, or cannot be judged from what is there.
What cannot be judged is not a fault.

| Axis | Look for |
|---|---|
| Advance | the difference from the closest work, and why it matters |
| Evidence | each central claim has a result that shows it, and not only one that fits it |
| Design | comparisons fair: same data, tuning, inputs, compute; strong baselines |
| Ablation | each part that is claimed to help is switched off alone |
| Statistics | seeds, spread, splits, what counts as one sample, test set used once |
| Reproduction | data, code, hyperparameters, hardware, prompts |
| Data | provenance, licence, leakage between training and test |
| Causes | a cause is claimed only where the design shows it |
| Scope | the claim stays inside what was tested; failures are shown |
| Figures and tables | labels, units, error bars, bold means best, claims match |
| Clarity | one name per thing, abstract and body agree |
| Ethics and limits | people, privacy, harm, licences, AI use |

Overfitting, no held-out test and leakage are checked first for a learned model. Then: the same
backbone and compute for the baselines, no oracle input that the baselines lack, each ablation
changing one component, and whether the metric measures what is claimed.

## Writing one

- **Where:** section, figure, table or line; if it cannot be found, say so and do not invent a place.
- **Claim:** what the paper says, in its meaning.
- **Why it is not shown yet:** the evidence that is there and what it lacks.
- **What would settle it:** an experiment, an analysis, a change of wording, or a smaller claim.
- **Severity:** `blocking` if a central claim cannot stand without it, `major` if it weakens an
  important part, `minor` if local. Impact decides, not effort or taste.

No quota of concerns, and "none found" is an answer. Each stands on a place in the text.
