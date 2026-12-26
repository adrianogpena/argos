-- Leitura: perfis de leitor (por tema) e tags vinculadas. As obras de cada perfil são calculadas na consulta.
-- any_of, two_of e themes são JSON [{source, name}]; media_ids é JSON com as obras vinculadas à mão (reading_media.id)
CREATE TABLE reading_profiles (name TEXT PRIMARY KEY, sort INTEGER NOT NULL,
  any_of TEXT NOT NULL CHECK (json_valid(any_of)), two_of TEXT NOT NULL CHECK (json_valid(two_of)),
  media_ids TEXT NOT NULL CHECK (json_valid(media_ids)), updated_at TEXT NOT NULL);
CREATE TABLE reading_profile_tags (name TEXT PRIMARY KEY, themes TEXT NOT NULL CHECK (json_valid(themes)));
CREATE TABLE reading_profile_links (profile TEXT NOT NULL REFERENCES reading_profiles(name) ON DELETE CASCADE,
  tag TEXT NOT NULL REFERENCES reading_profile_tags(name) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('base','linked')), sort INTEGER NOT NULL, PRIMARY KEY (profile, tag));
