-- Leitura: tudo o que o AniList informa sobre cada entrada e cada obra (só para análise pelo Claude, sem tela)
ALTER TABLE reading_items ADD COLUMN score_raw REAL;
ALTER TABLE reading_items ADD COLUMN private INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reading_items ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reading_items ADD COLUMN favourite INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reading_items ADD COLUMN listed_at TEXT;
ALTER TABLE reading_items ADD COLUMN custom_lists TEXT;
ALTER TABLE reading_items ADD COLUMN advanced_scores TEXT;
ALTER TABLE reading_items ADD COLUMN progress_ratio REAL GENERATED ALWAYS AS
  (CASE WHEN total_chapters > 0 THEN round(1.0 * progress / total_chapters, 3) END) VIRTUAL;

-- id = número da obra no AniList (reading_items.source_id)
CREATE TABLE reading_media (id INTEGER PRIMARY KEY, mal_id INTEGER,
  title_romaji TEXT, title_english TEXT, title_native TEXT, synonyms TEXT, description TEXT,
  format TEXT, status TEXT, origin TEXT, country TEXT, adult INTEGER NOT NULL DEFAULT 0,
  chapters INTEGER, volumes INTEGER, start_date TEXT, end_date TEXT,
  average_score INTEGER, mean_score INTEGER, popularity INTEGER, favourites INTEGER, trending INTEGER,
  hash TEXT NOT NULL, detail_hash TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE reading_tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT, category TEXT,
  adult INTEGER NOT NULL DEFAULT 0, general_spoiler INTEGER NOT NULL DEFAULT 0);
CREATE TABLE reading_media_tags (media_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, rank INTEGER,
  spoiler INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (media_id, tag_id));
CREATE INDEX reading_media_tags_tag ON reading_media_tags(tag_id, rank);
CREATE TABLE reading_media_genres (media_id INTEGER NOT NULL, genre TEXT NOT NULL, PRIMARY KEY (media_id, genre));
CREATE INDEX reading_media_genres_genre ON reading_media_genres(genre);
CREATE TABLE reading_media_staff (media_id INTEGER NOT NULL, staff_id INTEGER NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL, PRIMARY KEY (media_id, staff_id, role));
-- relation: ADAPTATION, SEQUEL, SIDE_STORY... ou RECOMMENDATION (com os votos em rating)
CREATE TABLE reading_media_links (media_id INTEGER NOT NULL, relation TEXT NOT NULL, other_id INTEGER NOT NULL,
  title TEXT, type TEXT, format TEXT, rating INTEGER, PRIMARY KEY (media_id, relation, other_id));
-- histórico de atividades do AniList (id de lá): de onde sai a última leitura; ch_from/ch_to = capítulos do registro
CREATE TABLE reading_activity (id INTEGER PRIMARY KEY, media_id INTEGER NOT NULL, at TEXT NOT NULL,
  status TEXT NOT NULL, ch_from INTEGER, ch_to INTEGER);
CREATE INDEX reading_activity_media ON reading_activity(media_id, at);
