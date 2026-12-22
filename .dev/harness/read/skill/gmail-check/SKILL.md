---
description: A Console task of kind gmail_check: read master's Google Scholar alert mails without changing them, turn every paper they name into one run of candidates, and move the mail watermark only once the run is filed.
---

# gmail-check

A task of kind `gmail_check` (rule `flow`, "Upkeep"), with the skill `console` around it. Below,
`$PY`, `$S` and `$C` are as the skills `read-tools` and `console` say, and `<dir>` is the task's
working folder; the mail run lies in `<dir>/mail/`.

1. **Fetch, read only.** `$PY $S/fetch_scholar_alerts.py --out <dir>/mail`. It reads the
   alert mails that came after the watermark (`library/scholar-alerts/state.json` of the upkeep
   folder, the vault's `02-papers`) without changing a flag or a mail, writes them and their
   manifest into the run folder, and stages the next watermark. The watermark is what makes each
   check take up where the last one ended: no job carries a window, and none repeats. On the
   first run, with no watermark, it reads the mails of the last 30 days. Run again on the same
   folder, it answers the same run. It answers `fetched`, `run_id` and `manifest`.
2. **Extract.** `$PY $S/google_scholar_readlist_extract.py --manifest <dir>/mail/manifest.json
   > <dir>/batch.json`: every paper the mails name, one row each, its subscription in `sources`
   and `why`. Say it with `line`: "3 alert mails, 41 papers".
3. **File the run.** `$C batch --job <n> --agent <me> --file <dir>/batch.json --done`. An empty
   run is filed too.
4. **Move the watermark, only when the answer says `"filed": true`:** write
   `{"run_id": "<run_id of step 1>", "filed": true}` to `<dir>/receipt.json`, then
   `$PY $S/fetch_scholar_alerts.py --out <dir>/mail --receipt <dir>/receipt.json`. A run not
   filed leaves the watermark where it was, so the next run reads the same mails again.
5. **Report** the mails read and the papers filed, as the batch's answer counts them.

**Settings.** The fetch reads `~/.cortex/.settings/gmail.json` (`user`,
`app_password`) by name; no agent reads or copies its values. When it is missing or refused, the script says which (exit 3:
missing, 4: unsafe, 5: refused); the task ends `--failed` with those words, naming the file
master fills, and nothing is filed.
