ALTER TABLE card_statements ADD COLUMN file TEXT;
ALTER TABLE card_statements ADD COLUMN note TEXT;
ALTER TABLE card_statements ADD COLUMN snapshot TEXT CHECK (snapshot IS NULL OR json_valid(snapshot));
