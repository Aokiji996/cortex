---
description: The two writes of read work to Zotero, both through the Zotero app on this machine so that a PDF lies in Zotero's own storage folder: a source master sends for a lesson, saved at once in the collection 04-archives with its note in the vault's 04-archives, and the works a paper's survey used, added to the collection 00-waitlist. How the right to write is held and what a command says without it. The writes of zotero_api.py are not in use; the Console's jobs write to Zotero by their own skills.
---

# zotero-read

Read work writes to master's Zotero library in two cases, each through the Zotero app on this
machine with the scripts of the skill `read-tools`, and each on master's word: a source master
sends for a lesson, and the works a paper's survey used. Below, `$PY` is as `read-tools` says,
run from its folder. The first is also the one write to the vault that waits for no merge:
master's sending the source is master's word for it. The second rests on master's standing word
for every paper's survey, and writes nothing to the vault.

## Writing through the Zotero app

Both writes go through the Zotero app on this machine (Zotero 10 or later) and its local API:
the item is made in master's library, and its PDF is stored in Zotero's own storage folder, as
a PDF master adds in the app is. Nothing goes to the online storage of zotero.org, whose 300 MB
are full, and Zotero's web API is not used for these writes.

- **Master allows writes once.** Zotero takes a write from another program only with a key it
  gives when master chooses "Always Allow" in its dialog. The workspace's Zotero MCP server asks
  for it (the session's tool `zotero_authorize_local_writes`) and keeps it in its own file; the
  scripts take it from there. So one "Always Allow" serves the session's `zotero` tools and the
  scripts together. "Allow" alone gives a key for one write, which is no right here. The tool
  waits for the answer 45 seconds, or up to 55 with its `timeout`: an answer given later makes a
  key in Zotero that the server never receives, and the dialog is asked for again. No agent
  reads, prints or copies the key, and no agent opens the dialog by itself: master is told the
  line below and says when.
- **Each command says first whether it may write.** The plan of a source and the dry run of a
  survey answer first `write`: `allowed`, or one line of what master must do. A command that
  writes (`--apply`, `--add`) stops with that same line before it fetches or writes anything.

  | `write` says | Means |
  |---|---|
  | `allow writes in Zotero: …` | no key is held: with Zotero open, `zotero_authorize_local_writes` asks, and master chooses "Always Allow" |
  | `allow writes in Zotero again: …` | Zotero no longer takes the saved key, or it was given by another Zotero database: the same again |
  | `update Zotero to version 10 or later: …` | this Zotero takes no writes from other programs |
  | `Zotero refuses writes: …` | another refusal, in Zotero's words |

- **A Zotero that cannot be read stops every command,** the dry run too, with one line:
  `start Zotero: nothing answers at 127.0.0.1:23119`, or `turn on Zotero's local API: …` (its
  settings, Advanced, "Allow other applications on this computer to communicate with Zotero").
- **Whether the key holds** is asked of Zotero with a write of nothing: Zotero checks the key,
  then refuses the empty list. Nothing is written and no dialog opens.
- **No Zotero setting is changed** by an agent. Zotero's own file sync later sends a new PDF where
  master's Zotero sends its files (its settings, Sync, File Syncing).

## A source master sends for a lesson

Master sent a source from outside in the coordinator's session: a link, a PDF or a title.
Master's sending it is master's word for this write (rule `flow`, "A lesson"): nothing is put
in review and nothing more is asked. The coordinator started you for this one source. You save
one item in Zotero, in the collection `04-archives`, and write its note into the vault's folder
`04-archives`. You hold no worktree for it: you do not call `take`, you change no file of the
project, and nothing of yours is put in review. Below, `<dir>` is a temporary folder outside
the vault and outside the project.

1. **Know what master sent.** A link or a PDF is opened for its title, its authors and its
   year, and saved as it is. For a title, find the one work master means with the session's
   search tools (menu `research`): its authors, its year, and its arXiv number, its DOI or its
   address. Where more than one work fits, save none: tell the coordinator the works that
   fit, each in one line, and it asks master which one is meant.
2. **The row.** `<dir>/row.json` holds one row:

       [{"id": "source", "title": "Stupid Spherical Harmonics (SH) Tricks",
         "authors": ["Peter-Pike Sloan"], "year": 2008,
         "url": "https://www.ppsloan.org/publications/StupidSH36.pdf",
         "pdf_url": "https://www.ppsloan.org/publications/StupidSH36.pdf"}]

   | Master sent | The row holds, beside `id`, `title` and what is known of `authors` and `year` |
   |---|---|
   | An arXiv address or number | `url` for the address, `arxiv_id` for the number; its PDF is found from either |
   | A DOI or a publisher's page | `doi`, `url`; `pdf_url` where an open PDF of it has an address |
   | A link to a PDF | `url` and `pdf_url`, both that link |
   | A PDF as a file | `pdf_path`, the file's full path; it is read where it lies and not copied |
   | A page with no PDF | `url` |

3. **The plan.** `$PY scripts/import_candidates.py --candidates <dir>/row.json --collection
   04-archives --preview > <dir>/plan.json`. It writes nothing, and its one row says what the
   save would do. It is the script's own plan, which binds the save to this row; it is not sent
   to master.

   | The plan says | Then |
   |---|---|
   | `write` is not `allowed` | nothing can be saved: tell the coordinator that line (above, "Writing through the Zotero app") and end your turn |
   | `create` | the item as it would be made, in the collection whose key it names, and its PDF (`pdf_url`, or `pdf_path`) |
   | `exists` | Zotero holds the work already, under that `item_key`. Nothing is saved and no note is written: the source is named from where it lies (skill `learn`, "The source line") |
   | `skip` | the row has no title, nothing that says where the work is, or a `pdf_path` that names no PDF file: nothing can be saved, and `why` says which |
   | The script stops with `Missing or ambiguous Zotero collection: 04-archives` | Zotero has no collection of that name, or two. You make none and save nothing: the coordinator says so to master |
   | The script stops with `start Zotero: …` or `turn on Zotero's local API: …` | Zotero cannot be read: nothing is saved, and the coordinator tells master that line |

4. **Say why, then save.** In one line: "Saving Sloan 2008 into Zotero's collection 04-archives:
   master sent it for Spherical Harmonics". Then `$PY scripts/import_candidates.py --candidates
   <dir>/row.json --collection 04-archives --apply --plan <dir>/plan.json`.

   | It answers | Zotero holds |
   |---|---|
   | `imported`, with `item_key` and `pdf` | the item in the collection, and its PDF under the key `pdf` |
   | `incomplete`, with `item_key` and the error `PDF missing or invalid` | the item in the collection, with no PDF: a page that has none, or a PDF that could not be fetched. The script exits 1 for it |
   | `incomplete` with another error | what the error says, with Zotero's own words where Zotero refused (`Zotero answered 403: …`). A failure that may pass (the network, an upload) is tried once more with the same command, which makes no second item and takes up at the step that failed; any other is told to the coordinator as it is |

5. **Look again** at what was written: `zotero_get_item_metadata` of the session's `zotero`
   tools, with the `item_key`, and `zotero_get_item_children` for its PDF. They read the Zotero
   of this machine, which holds the item at once.
6. **The note.** One file, `00-brain/04-archives/<title>.md`: the item's title, with each
   character a file's name or a wiki link cannot hold (`/ \ : * ? " < > | # ^ [ ]`) written as
   `-`. A file of that name that stands already is left as it is, and the coordinator is told.

       ---
       title: "Stupid Spherical Harmonics (SH) Tricks"
       zotero_item_key: "ABCD2345"
       url: "https://www.ppsloan.org/publications/StupidSH36.pdf"
       tags:
         - source
       ---
       # Stupid Spherical Harmonics (SH) Tricks

       [Open PDF in Zotero](zotero://open-pdf/library/items/PDFKEY12) · [Show in Zotero](zotero://select/library/items/ABCD2345)

       Peter-Pike Sloan, 2008. Sent for the lesson Spherical Harmonics.

   The first link stands only where the item has a PDF, and the lesson is named only where
   master named one. The note holds nothing of the source's content: no summary, no read, no
   PDF. It lies outside the project, so it is no item, is put in review nowhere, and is
   committed nowhere.
7. **Tell the coordinator** what was saved, in one mail: the item's key, whether its PDF is
   there, and the note's full path; or what was not saved, and why. Mail is
   `~/.cortex/.dev/bin/cortex orca orchestration send --to <coordinator's terminal> --subject "source: <what>" --body "<the rest>"`.
   Never run a bare `orca`.

- **One source, one item, one note, and nothing else.** No collection is made, renamed or
  deleted, no other item is changed, and no doc of a lesson is written: what master wants done
  with the source is asked for in the coordinator's session.
- **Only what master sent.** A source an agent found by itself is never saved this way; the
  works of a paper's survey go their own way, below.

**Writing** needs Zotero open and master's "Always Allow" (above, "Writing through the Zotero
app"). No key of zotero.org is used.

## The works of a paper's survey

A paper's reader surveys the works around the paper before it reads (skill `paper-read`,
`references/survey.md`). A work it opened there and the read uses, which Zotero does not hold
yet, is added to Zotero's collection `00-waitlist`, together with its PDF: it waits there for
master to class or read it. Master's standing word covers this write, for every paper: nothing
is put in review for it and nothing more is asked. Below, `$S` is the scripts folder and
`<dir>` your temporary folder, outside the vault and outside the project. <!-- ai: master-request 2026-12-22 -->

1. **The works.** `<dir>/works.json` holds one row per work the read uses, and no other:

       [{"title": "Surfels: Surface Elements as Rendering Primitives",
         "authors": ["Hanspeter Pfister", "Matthias Zwicker", "Jeroen van Baar", "Markus Gross"],
         "year": 2000, "venue": "SIGGRAPH", "doi": "10.1145/344779.344936",
         "pdf_url": "https://www.merl.com/publications/docs/TR2000-10.pdf", "used_as": "source"}]

   | Field | Holds |
   |---|---|
   | `title`, `authors`, `year`, `venue` | the work, as it names itself; the first author first |
   | `doi`, `arxiv_id`, `url` | where it is: at least one, and both the DOI and the arXiv number where the work has both |
   | `pdf_url`, or `pdf_path` | a free and lawful PDF of it: its address on arXiv, at the publisher's open access, on its authors' page or in an open repository, or the file you downloaded from there into `<dir>`. An arXiv number names its own PDF. A work with no such PDF is not added |
   | `used_as` | `baseline`, `source` (a step of an innovation's chain) or `competitor`: what the read uses it as. A row without it is not added |

2. **The dry run.** `$PY $S/survey_add.py <dir>/works.json`. It writes nothing to Zotero; it
   fetches each PDF into a folder of its own, which it removes, to see that it is one. It
   answers first `write`: `allowed`, or the one line of what master must do before anything can
   be added (above, "Writing through the Zotero app"). Then three lists:

   | List | Holds |
   |---|---|
   | `in_zotero` | the works Zotero holds already, each with its `item_key` and what it was known by (`matched_by`: `doi`, `arxiv` or `title`). Nothing of them is added, moved or changed, and the read names each by that key |
   | `would_add` | the works that would be added to `00-waitlist`, each with `pdf_from`: the address or the file its PDF comes from |
   | `not_added` | the works that would not be added, each with `why`: `no PDF found`, with the work's `title`, `authors`, `year` and `link`; or a row with no `used_as`, a row that repeats an earlier one, a row with no title or nothing that says where the work is. After `--add` also a write that Zotero refused or that failed, with `failed` and Zotero's own words (below) |

3. **Say why, then add.** In one line: "Adding 3 works of the survey of
   huang2DGaussianSplatting2024 to Zotero's collection 00-waitlist, each with its PDF". Then
   `$PY $S/survey_add.py <dir>/works.json --add`. It answers `in_zotero` and `not_added` as
   the dry run does, and `added`: each new item with its `item_key`, the key of its PDF
   (`pdf`) and `pdf_from`. A write that failed stands in `not_added` with `failed` and its
   `why`, and the command exits 1:

   | `why` begins | Means |
   |---|---|
   | `Zotero refused the item: …`, `Zotero refused the PDF: …`, `Zotero answered <code>: …` | Zotero refused that write, and says why in its own words |
   | `Zotero does not hold the PDF in its storage folder under the new item` | the upload ended, and the look after it found no such file there |

   Each of them ends with `the new item was removed again`, or with `remove it by hand` (below).
   When `write` was not `allowed`, `--add` adds nothing: it stops with that line, and every
   work stands in the read and the record as not added, with that line as its reason.
4. **The keys go into the read and the record.** The read names each work by its `item_key`,
   the one Zotero had or the new one (skill `paper-read`, `references/contents.md`), and the
   survey's record marks the added ones. The session's `zotero` tools show an added item at once.
5. **Tell the coordinator** with the line that the read is in review: the number of works added
   and their titles, and each work that was not added, with its reason (`no PDF found`, or the
   write Zotero refused, in its words), its title, authors, year and link, so that master can
   add it by hand. When nothing could be written, the one line of what master must do. The
   survey's record lists the same.

- **Whether Zotero holds a work is looked up in the whole library,** every collection, also
  those the collections' pages leave out (`00-project`, `00-test`, `00-waitlist`). A work is
  one Zotero holds when one of these agrees:
  - the DOI, however it is written;
  - the arXiv number, without its version, also read out of an arXiv DOI or address: every
    version of a preprint is one work;
  - the title with the first author's family name, whatever the year, so that a preprint and
    its published paper are one work. Titles are compared without case, accents, punctuation
    and LaTeX marks. Where one side names no author, the year decides, a year apart at most;
    where it names no year either, the title alone.
- **A work that is there is never added again.** The read uses the key of the item that
  exists, and that item stays where it is and as it is.
- **Two surveys never add one work twice.** The command looks at the library once more right
  before each write, for what came or changed since its first look, and makes that look and
  the write under one lock of this machine: a second survey waits there until the first has
  written, and then finds its items. A work another survey added meanwhile comes back in
  `in_zotero`, with that item's key.
- **Every item the survey adds has its PDF.** The PDF is got first, and it must be a real one:
  a file that opens as a PDF with at least one page, not a page of a site saved under a PDF's
  name, not an empty or cut file. Only then is the item made and the PDF put under it, named as
  the Zotero app names a file it stores (`Pfister and Zwicker - 2000 - Surfels….pdf`). The
  command then looks at the new item and sees that Zotero holds that very file as its PDF: an
  attachment stored in Zotero's storage folder, whose file there has the checksum of the one
  fetched.
  When the PDF did not arrive, it removes that one new item again and says so (`the new item
  was removed again`). Should that removal fail too, it names the item's key (`remove it by
  hand`): tell the coordinator at once.
- **Only a free and lawful PDF.** arXiv, the publisher's open access, the authors' page, an
  open repository. Never Sci-Hub or another copy taken past a wall, and never a file that only
  stands for the paper (its abstract page, a slide, a poster).
- **Into `00-waitlist` only.** The command names no other collection and makes none. When
  Zotero has no collection of that name, or two, it stops with `Missing or ambiguous Zotero
  collection: 00-waitlist` and nothing is added: go on with the read, name the works by their
  links, and tell the coordinator.
- **Only a work the survey opened and the read uses.** Never a search hit, a work you did not
  open, or a paper someone else might like.
- **Nothing that is there is touched.** No item is moved to another collection, no tag, note or
  field of an existing item is written, and nothing is deleted but an item this very run made
  and could not give its PDF.
- **By this command only.** `zotero_api.py` and the writing tools of the session's `zotero`
  tools are not used for it.

Writing needs Zotero open and master's "Always Allow" (above, "Writing through the Zotero
app"); without them nothing is added.

## Not in use: `zotero_api.py`

`zotero_api.py` writes through Zotero's web API: items, collections, an item's fields and the
trash. Read work uses none of it, and no agent runs its writes: a file written through the web
API goes to the online storage of zotero.org, which is full.
