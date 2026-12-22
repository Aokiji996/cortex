-- papers.db: the Console's jobs, master's decisions on their previews, the candidates their runs
-- filed, and the lines for the coordinator that the hub has not taken yet. A project is the hub's
-- name (`library`); an agent is named `<project>/<name>` (`library/j-12`), as the coordinator
-- named it. A store written by the service that repeated jobs holds four more columns of jobs
-- (repeat_days, next_at, since, parent): they are left where they are and never read (store.go).

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL,
  kind TEXT NOT NULL,
  input TEXT NOT NULL,                    -- JSON object
  state TEXT NOT NULL CHECK (state IN ('asked', 'running', 'waiting', 'done', 'failed', 'stopped')),
  line TEXT NOT NULL DEFAULT '',
  preview TEXT NOT NULL DEFAULT '[]',     -- JSON rows; only the selected rows remain after a decision
  preview_n INTEGER NOT NULL DEFAULT 0,
  previewed_at TEXT NOT NULL DEFAULT '',  -- when the standing preview was sent
  report TEXT,                            -- JSON object
  told TEXT NOT NULL DEFAULT '',          -- when a line of it last reached the coordinator; '' while one waits
  agent TEXT,                             -- the last agent that changed it through work, or made it
  holder TEXT,                            -- the agent that last took it
  waiting_worker INTEGER NOT NULL DEFAULT 0, -- set by the earlier service only: its holder was gone when master decided
  held_at TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT '',
  ended_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_project ON jobs(project, id);

CREATE TABLE IF NOT EXISTS job_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job INTEGER NOT NULL REFERENCES jobs(id),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'dropped', 'stopped')),
  rows TEXT NOT NULL DEFAULT '[]',        -- the selected row ids, in the preview's order
  selected TEXT NOT NULL DEFAULT '[]',    -- the selected rows themselves
  acted INTEGER NOT NULL DEFAULT 0,       -- a holder changed the job after this decision
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_decisions_job ON job_decisions(job, id);

-- The agents a work answer has carried a decision to.
CREATE TABLE IF NOT EXISTS job_decision_seen (
  decision INTEGER NOT NULL REFERENCES job_decisions(id),
  agent TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (decision, agent)
);

-- Candidates are filed by jobs. A run filed with no row stays out of the lists.
CREATE TABLE IF NOT EXISTS candidate_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL,
  job INTEGER NOT NULL UNIQUE REFERENCES jobs(id),
  queries TEXT NOT NULL DEFAULT '[]',
  opened_at TEXT NOT NULL,
  filed_at TEXT NOT NULL DEFAULT '',
  partial INTEGER NOT NULL DEFAULT 0,
  given INTEGER NOT NULL DEFAULT 0,
  known INTEGER NOT NULL DEFAULT 0,
  merged INTEGER NOT NULL DEFAULT 0,
  known_rows TEXT NOT NULL DEFAULT '{}'   -- earlier candidates this open run found again
);
CREATE INDEX IF NOT EXISTS candidate_batches_project ON candidate_batches(project, id);

CREATE TABLE IF NOT EXISTS candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL,
  batch INTEGER NOT NULL REFERENCES candidate_batches(id),
  title TEXT NOT NULL,
  authors TEXT NOT NULL,
  year INTEGER,
  venue TEXT NOT NULL,
  doi TEXT NOT NULL,
  arxiv_id TEXT NOT NULL,
  url TEXT NOT NULL,
  pdf_url TEXT NOT NULL,
  abstract TEXT NOT NULL,
  relevance REAL,
  why TEXT NOT NULL,
  sources TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'dropped', 'imported')),
  key TEXT NOT NULL DEFAULT '',
  import_job INTEGER REFERENCES jobs(id),
  n_doi TEXT NOT NULL,
  n_arxiv TEXT NOT NULL,
  n_title TEXT NOT NULL,
  also TEXT NOT NULL DEFAULT '[]',
  variants TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS candidates_project ON candidates(project, id);
CREATE INDEX IF NOT EXISTS candidates_batch ON candidates(batch, id);
CREATE INDEX IF NOT EXISTS candidates_import ON candidates(import_job) WHERE import_job IS NOT NULL;

-- An import's reader gets the same rows on every retry, even while their open run still fills
-- in fields.
CREATE TABLE IF NOT EXISTS candidate_import_rows (
  job INTEGER NOT NULL REFERENCES jobs(id),
  candidate INTEGER NOT NULL REFERENCES candidates(id),
  place INTEGER NOT NULL,
  row TEXT NOT NULL,
  PRIMARY KEY (job, place)
);
CREATE INDEX IF NOT EXISTS candidate_import_rows_candidate ON candidate_import_rows(candidate);

-- The forms a candidate is matched by: its own fields and its shown variants.
CREATE TABLE IF NOT EXISTS candidate_forms (
  candidate INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  project TEXT NOT NULL,
  n_doi TEXT NOT NULL,
  n_arxiv TEXT NOT NULL,
  n_title TEXT NOT NULL,
  PRIMARY KEY (candidate, n_doi, n_arxiv, n_title)
);
CREATE INDEX IF NOT EXISTS candidate_forms_doi ON candidate_forms(project, n_doi);
CREATE INDEX IF NOT EXISTS candidate_forms_arxiv ON candidate_forms(project, n_arxiv);
CREATE INDEX IF NOT EXISTS candidate_forms_title ON candidate_forms(project, n_title);

-- The lines for the coordinator that the hub has not taken yet, oldest first: key names the job
-- (`job:<id>`), title is the line. renew is the earlier service's and means nothing now.
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project TEXT NOT NULL,
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  renew INTEGER NOT NULL DEFAULT 1,
  at TEXT NOT NULL
);
