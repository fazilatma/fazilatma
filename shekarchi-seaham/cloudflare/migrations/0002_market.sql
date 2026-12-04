CREATE TABLE IF NOT EXISTS market_series (key TEXT PRIMARY KEY,payload TEXT NOT NULL,updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS market_runs (id TEXT PRIMARY KEY,started INTEGER NOT NULL,finished INTEGER,status TEXT NOT NULL,payload TEXT);
CREATE TABLE IF NOT EXISTS market_portfolios (market TEXT PRIMARY KEY,payload TEXT NOT NULL,updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS market_runs_started ON market_runs(started);
