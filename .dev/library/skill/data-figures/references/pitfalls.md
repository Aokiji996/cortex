# What is refused, and what is drawn instead

When a request would lead to one of these, say what goes wrong and draw the other one.

| Refused | Why | Instead |
|---|---|---|
| Mean bars alone | hide n, skew and outliers | points with a box, or bars with all points and a named spread |
| A second y axis | two scales can be made to agree or to cross | two panels with a shared x axis |
| Pie and 3D | angles and perspective misread | ordered bars, heatmap |
| Bars not from zero | a small gap looks large | zero, or points instead of bars |
| A colour scale without a bar | the reader cannot read the values | a labelled bar, limits shared |
| A line through categories | implies an order | points or bars |
| Many colours | cannot be told apart | five at most, then direct labels or small multiples |
| Program names in a legend | not words of the paper | the paper's own method names, spelled the same everywhere |
| An unexplained error bar | SD, SEM and CI differ by a factor | name it in the caption with n |
| Decoration, gradients, dense grids | covers the data | fewer marks |
| Low resolution, Type 3 fonts | rejected, or unreadable in print | vector, fonts embedded, TrueType or what the venue asks |
| Several claims in one figure | none is read | one claim, or panels that share one |
| Red against green | not seen by some readers | colour-blind palette and a second cue |
| Rainbow maps | false peaks | viridis, magma, cividis |
| Stars alone | not checkable | test, comparison, correction in the caption |
| Missing glyphs | a minus sign or a Greek letter becomes a box | check the rendered PDF |
| Cut text, a legend over data | only seen after export | look at the exported file |
| Panel letters at odd places | look careless | one offset from each axes' corner, in points |
| A missing value drawn as zero | it reads as a result | leave it out, with a mark |
| Series joined that were measured differently | a step that is not in the data | a visible break, named in the caption |
| A best run shown as typical | claims more than the data hold | every run, or the median with spread |
