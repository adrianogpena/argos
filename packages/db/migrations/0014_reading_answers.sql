-- Leitura: a resposta do dono sobre uma obra (recomendada, da lista ou lida fora do AniList). Uma linha por obra.
-- mu_id = ficha do MangaUpdates; media_id = obra no AniList. titles, genres, categories e recommendations são JSON
-- (como em reading_mu). answer nulo = lida, ainda sem avaliação.
CREATE TABLE reading_answers (id TEXT PRIMARY KEY, mu_id INTEGER UNIQUE, media_id INTEGER UNIQUE,
  title TEXT NOT NULL, titles TEXT NOT NULL CHECK (json_valid(titles)), url TEXT,
  kind TEXT CHECK (kind IN ('manga','manhwa','manhua','novel')),
  answer TEXT CHECK (answer IN ('not_interested','later','loved','liked','indifferent','hated','forgot')),
  situation TEXT CHECK (situation IN ('reading','finished','stopped')), reason TEXT,
  genres TEXT NOT NULL DEFAULT '[]', categories TEXT NOT NULL DEFAULT '[]', recommendations TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (mu_id IS NOT NULL OR media_id IS NOT NULL), CHECK (answer IS NOT NULL OR situation IS NOT NULL));
