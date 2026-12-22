# Common problem patterns in reference verification

This document records the common patterns of metadata errors in scholarly references, to be
consulted during verification.

## 1. Volume year and DOI year do not match

**Root cause:** the year in a DOI number is usually the year of submission or of the manuscript number, while a citation follows the journal's volume year.

| Pattern | What it means | Example |
|------|------|------|
| DOI year < volume year | The manuscript number precedes formal publication | DOI holds 2024, volume is 2025 → cite **2025** |
| DOI year > volume year | The manuscript was handled across a year's end | DOI holds 2025, actually published 2026 → cite **2026** |
| Online year ≠ volume year | Online at a year's end, in the next year's volume | Online 2024-12-31, volume is 2025 → cite **2025** |

**Rule of judgment:** the journal's official volume year comes first; with no volume number, the online year counts.

## 2. Problems with author names

### 2.1 A wholly invented first author

The most common "hallucination" when an AI generates a citation: the authors differ entirely from the DOI's real authors. It is the most serious error.

**How to detect:** query CrossRef / IEEE by DOI and compare the first author's family name.

### 2.2 Author order reversed

In a database export or when sorted by hand, an author who is not the first may be put first.

**How to detect:** the order of authors on the journal's official page counts.

### 2.3 Spanish and Portuguese double family names

A double family name (father's name + mother's name) has several abbreviated forms, and **all count as correct**:
- `Álvarez López Y` = `López Y Á` = `Alvarez Lopez Y`

They are the same person; the entry takes the form the paper itself prints.

## 3. Page errors

They often occur in these situations:
- The pages of a preprint and of the formal publication differ
- An early version of a conference paper vs the final version
- The same paper has different pages in a journal and in proceedings
- A slip of a line in manual entry (the pages of the line above pasted into the line below)

**How to detect:** the official site of the journal or conference counts; do not trust a database export lightly.

## 4. DOI problems

### 4.1 The DOI points to a different paper

The DOI is well formed but points to a wholly different work, usually because one digit of the number was written wrong (such as 482157→482187).

**How to detect:** query CrossRef by DOI and compare whether the returned title matches.

### 4.2 The DOI of an old IEEE paper returns 404

For IEEE papers from before 2000, the DOI often returns 404 in Crossref but can be found in IEEE Xplore. **It should not be marked as an error.**

### 4.3 Several DOIs for one paper

A preprint, the formal publication and an OA version may have different DOIs; prefer the DOI of the formal publication.

## 5. The year of a conference paper

- The same paper may have different pages and years in the proceedings and in a journal's special issue
- A conference may have several aliases; the IEEE or official name counts
- The year is the year the conference was actually held, not the year the proceedings were published

## 6. Theses

- Many theses from before the 2000s were never digitised
- Pages may be left out

## 7. Product manuals and technical reports

- How to verify: confirm that the product or institution really exists and that its official site can be reached
- The year is the release year of the version consulted

## 8. Historical changes of a publisher's name

The IEE (Institution of Electrical Engineers) merged with the IIE (Institution of Incorporated Engineers) in 2006 into the IET (Institution of Engineering and Technology). Books published before 2006 should be marked **IEE**, not IET. Both names point to the same institution, but a citation should respect the historical name.
