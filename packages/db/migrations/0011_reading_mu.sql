-- Leitura: complemento do MangaUpdates para perfis e recomendações. O AniList continua sendo a fonte do que o dono lê.
-- media_id = reading_media.id; genres, categories, recommendations e candidates são JSON
CREATE TABLE reading_mu (media_id INTEGER PRIMARY KEY, mu_id INTEGER,
  match TEXT NOT NULL CHECK (match IN ('auto','manual','doubt','none')),
  title TEXT, url TEXT, latest_chapter INTEGER, status_text TEXT, scanlated INTEGER, licensed INTEGER,
  rating REAL, rating_votes INTEGER, genres TEXT, categories TEXT, recommendations TEXT, candidates TEXT,
  checked_at TEXT NOT NULL);
