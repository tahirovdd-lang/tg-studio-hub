CREATE TABLE hub_events (
  id TEXT PRIMARY KEY NOT NULL,
  project TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('visit','customer','lead','ad_spend')),
  source TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0 CHECK(amount >= 0),
  paid INTEGER NOT NULL DEFAULT 0 CHECK(paid IN (0,1)),
  day TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX hub_events_day_project ON hub_events(day,project);
--> statement-breakpoint
CREATE TABLE hub_reports (
  id TEXT PRIMARY KEY NOT NULL,
  project TEXT NOT NULL,
  agent TEXT NOT NULL,
  report TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE hub_state (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
