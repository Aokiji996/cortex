# The caption and the checks

## The caption

- It can be read without the text: what is shown, each panel, each encoding, the data set, the
  number of runs, the error bars and the test.
- A short title as a noun phrase or the finding, then the panels in the present tense, then the
  statistics. Abbreviations of the figure are spelled out.
- The last sentence may say what follows from it, only when the panel shows it.
- The caption says what is shown and how to read it; the text says what it means. The full numbers
  stand once, in one of the two.
- Data taken from elsewhere is named with its source, version and day, and what was computed from it.
- A venue's limit on words holds over all of this: read it with `venue-templates`.
- Each figure has a caption, a label and a reference in the text.
- Alternative text where the venue asks for it: the kind of plot, the axes, the main pattern; no
  new claim.

## The checks

Run by the one who drew it, then by the one who reviews it.

1. **The numbers:** open the data file and compare three values with the plot and with the text.
2. **The script:** it runs from the data file alone and gives the same figure.
3. **The rendered page:** export to PDF, render a PNG at 150 dpi at the printed size, and look:
   - is all text readable and 6 pt or more, subscripts too;
   - does anything overlap, collide or leave the page;
   - are the panels of a row and a column aligned, and the letters in place;
   - does the main panel stand out;
   - are axes, units, colour bars and error bars named;
   - does it read in grey;
   - do the same methods have the same colours as in the other figures.
4. **The file:** fonts embedded, TrueType or what the venue asks, no Type 3 (`pdffonts`, if it is there), vector for plots.
5. **The claim:** cover the caption. If the figure does not say the claim, change the figure.

At most three rounds of looking and changing; what still stands goes to master with the hand-in.
A check that passes does not say that the figure is good.
