-- Leitura: mangás, manhwas, manhuas e novels (lista sincronizada do AniList ou lançada à mão)
CREATE TABLE reading_items (id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('anilist','manual')), source_id TEXT,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  kind TEXT NOT NULL CHECK (kind IN ('manga','manhwa','manhua','novel')),
  status TEXT NOT NULL CHECK (status IN ('reading','planning','completed','rereading','paused','dropped')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0), volumes INTEGER CHECK (volumes >= 0),
  total_chapters INTEGER CHECK (total_chapters >= 0), total_volumes INTEGER CHECK (total_volumes >= 0),
  score INTEGER CHECK (score BETWEEN 0 AND 100), repeat INTEGER NOT NULL DEFAULT 0,
  started TEXT, completed TEXT, url TEXT, notes TEXT, activity_at TEXT,
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL,
  UNIQUE (source, source_id));
CREATE INDEX reading_items_status ON reading_items(status, kind);
