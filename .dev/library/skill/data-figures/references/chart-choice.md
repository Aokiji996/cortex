# Which plot for which data

Three questions, in this order: how many variables and of what kind, what the claim is, how much
data there is. The same numbers drawn for another claim need another plot.

| The data | First choice | Second | Not this |
|---|---|---|---|
| One measure, its spread | histogram or density | box, violin | line, pie |
| Shares of a whole | horizontal bars, ordered by value | one stacked bar | pie, 3D |
| Groups and a measure, n below 3 per group | every point | | box, violin, mean bar |
| Groups and a measure, n 3 to 9 | strip plot of all points | dot plot with interval | box, mean bar |
| Groups and a measure, n 10 to 29 | box or violin with all points | bars with points and spread | mean bar alone |
| Groups and a measure, n from 30 | box, violin, or bars with spread | | mean bar with no spread |
| Two measures | scatter with a fit and its 95% band | hexbin or 2D density over 1000 points | line |
| A measure over time, dose or steps | line with a band | step plot | bars |
| A category on x | points, boxes or bars | | a line that joins categories |
| Up to 8 measures together | pair plot | correlation heatmap | |
| More measures, or a matrix | heatmap with a perceptual map | table | 3D surface |
| A binary prediction | ROC or PR curve with a confusion matrix | | accuracy bars alone |
| Runs of three methods or more over benchmarks | dots per benchmark, best marked | small multiples | radar |
| Ablation | ordered bars or dots with spread from zero | table | stacked deltas |
| A sweep of a parameter | line over the parameter, log axis where it spans decades | | bars |

- A learning curve over seeds is the mean with a band that the caption defines; show single seeds
  thin behind it when they differ much.
- Time or cost against quality is a scatter with one label per method.
- Matched runs are drawn as differences, with a line at zero. Two methods on the same cells are
  drawn as their difference in each cell, one point per cell with a line at zero, or as their
  ratio on a log axis with a line at one where the values span an order of magnitude or more.
- Split a figure with more than about 12 combinations, 8 categories on x, 5 legend entries, or two
  claims.
