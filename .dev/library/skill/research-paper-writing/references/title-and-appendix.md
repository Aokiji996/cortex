# Title and appendix

## Title

- Names the thing the paper gives and the problem it solves, in words its readers search for.
- No "novel", no "towards" unless the paper stops short of the aim, no abbreviation nobody knows.
- A short name for the method helps if it is used in the whole paper in the same spelling.
- Fits on two lines in the venue's style.

## What goes to the appendix

Ask of each result what it does, and place it by that:

| It | Goes to |
|---|---|
| Advances the main claim | main text |
| Must be seen to accept it | main text, short |
| Bounds it or changes how it is read | main text, also if it is a side study |
| Shows it holds under other settings or seeds | appendix, with a pointer |
| Says how it was done: splits, hyperparameters, hardware | appendix or code |
| Is a failure case that changes the reading | main text; else appendix |

- A result against the claim is never put only in the appendix.
- Remove a paragraph in thought: if the reader still accepts the claim, it goes to the appendix or out.
- Main text says what was found, captions how to read a figure, the appendix why it survives a
  closer look. The full numbers stand in one of them.

## The appendix itself

- Each section is referenced from the main text, by its letter.
- It opens with a list of what it holds, if it is long.
- What a reader needs to reproduce the paper stands in it or in the code: data sets and splits,
  hyperparameters, seeds, hardware and time, metric definitions, prompts.
- More results have the same form as those in the main text: same names, same units.
- Nothing in it contradicts a number in the main text.
