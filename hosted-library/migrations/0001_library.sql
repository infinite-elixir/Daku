CREATE TABLE library_import (
    id INTEGER PRIMARY KEY CHECK (id = 1)
);

CREATE TABLE titles (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('movie', 'series', 'anime')),
    year INTEGER,
    imdb_id TEXT,
    anilist_id INTEGER,
    added_at TEXT NOT NULL,
    wanted INTEGER NOT NULL CHECK (wanted IN (0, 1)),
    wanted_at TEXT,
    watch_status TEXT CHECK (watch_status IN ('planning', 'watching', 'completed', 'dropped', 'on_hold')),
    status_changed_at TEXT
);

CREATE INDEX titles_by_name ON titles (title COLLATE NOCASE, id);

CREATE TABLE episodes (
    id TEXT PRIMARY KEY NOT NULL,
    title_id TEXT NOT NULL REFERENCES titles (id) ON DELETE CASCADE,
    season INTEGER NOT NULL,
    episode INTEGER NOT NULL,
    name TEXT,
    air_date TEXT,
    watched INTEGER NOT NULL CHECK (watched IN (0, 1)),
    watched_at TEXT
);

CREATE INDEX episodes_by_title ON episodes (title_id, season, episode, id);
