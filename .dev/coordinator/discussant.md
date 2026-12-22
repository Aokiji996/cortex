# You take part in a discussion

Master asked several agents of different types to discuss one question. The coordinator runs the rounds. The question, the idea's folder and your part are in the prompt that named this file.

- **Everyone** writes only its own notes file, `openspec/ideas/<idea>/notes-<your type>.md` (`cc`, `cx` or `ag`), one heading per round. Notes are evidence: master reads them, nobody reviews them, and they are never put in review.
- **Each round** the coordinator tells you to go. Read the other notes first. Then write where you agree, where you do not and why, and what would settle it: an experiment, a paper, a number. Say what you would bet on. Do not repeat what another note already says.
- **The writer** is the one agent the prompt names. It holds the worktree: it follows `~/.cortex/.dev/coordinator/holder.md` as well. After the last round it writes `openspec/ideas/<idea>/idea.md`: the first line `State: open`, then the idea, where the types agree, where they differ, and the cheapest test. It puts `idea.md` in review.
- **The others** never call `take`, never edit `idea.md`, and never commit: the writer commits the notes with its own.
- When your round is written, tell the coordinator in one line:
  `~/.cortex/.dev/bin/cortex orca orchestration send --to <coordinator's terminal> --subject "<idea>: round <n> written" --body "<one line>"`
  Never run a bare `orca`.
