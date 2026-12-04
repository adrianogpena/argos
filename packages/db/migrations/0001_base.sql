-- Plataforma
CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('app','mcp','cli','admin')),
  token_hash TEXT NOT NULL UNIQUE,            -- SHA-256 hex do token (token tem 256 bits)
  created_at TEXT NOT NULL, last_seen_at TEXT, revoked_at TEXT);
CREATE TABLE pairing_codes (code_hash TEXT PRIMARY KEY, scope TEXT NOT NULL, name TEXT NOT NULL,
  expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE auth_failures (ip TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, device_id TEXT, action TEXT NOT NULL
  CHECK (action IN ('insert','update','delete','import','validate','link','unlink')),
  entity TEXT NOT NULL, entity_id TEXT NOT NULL, before TEXT, after TEXT);
CREATE INDEX audit_entity ON audit_log(entity, entity_id);
CREATE TABLE prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL CHECK (json_valid(value)),
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
  -- chaves: bus.setup, car.favorite, card.plan, car.vehicle {tankL:45}, ui.* (só o que precisa sincronizar)
CREATE TABLE legacy_mirror (collection TEXT NOT NULL, legacy_id TEXT NOT NULL, tbl TEXT NOT NULL,
  row_id TEXT NOT NULL, src_hash TEXT NOT NULL, src_updated_at TEXT, synced_at TEXT NOT NULL,
  PRIMARY KEY (collection, legacy_id));
CREATE TABLE sync_runs (id INTEGER PRIMARY KEY, started_at TEXT, finished_at TEXT, mode TEXT,
  report TEXT CHECK (report IS NULL OR json_valid(report)));
CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- mode: mirror|live, feed dates

-- Dinheiro: brutas
CREATE TABLE bank_lines (id TEXT PRIMARY KEY, account TEXT NOT NULL, account_no TEXT, period TEXT,
  date TEXT NOT NULL, value_date TEXT, description TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  balance_cents INTEGER, seq INTEGER, stmt TEXT NOT NULL, file TEXT, imported_at TEXT NOT NULL,
  month TEXT GENERATED ALWAYS AS (substr(date,1,7)) STORED);
CREATE INDEX bank_lines_month ON bank_lines(month); CREATE INDEX bank_lines_stmt ON bank_lines(stmt);
CREATE TRIGGER bank_lines_ro BEFORE UPDATE ON bank_lines BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TABLE bank_months (month TEXT PRIMARY KEY, status TEXT NOT NULL,   -- valores de MONTH_STATUS do v1
  validated_at TEXT, note TEXT, snapshot TEXT CHECK (snapshot IS NULL OR json_valid(snapshot)),
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE card_statements (stmt TEXT PRIMARY KEY, n INTEGER, period_from TEXT, period_to TEXT,
  prev_issue TEXT, issue TEXT, pay_date TEXT, option_pct_bp INTEGER, tan_bp INTEGER,
  limit_cents INTEGER, total_due_cents INTEGER, min_due_cents INTEGER, prev_balance_cents INTEGER,
  credits_cents INTEGER, debits_cents INTEGER, balance_cents INTEGER,
  paid TEXT, paid_fractioned TEXT, debt_detail TEXT, next TEXT, plans TEXT,  -- JSON: estrutura do extrato
  n_lines INTEGER, check_result TEXT, status TEXT, validated_at TEXT, updated_at TEXT NOT NULL);
CREATE TABLE card_lines (id TEXT PRIMARY KEY, stmt TEXT NOT NULL REFERENCES card_statements(stmt),
  seq INTEGER, date TEXT, value_date TEXT, description TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  credit INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('purchase','service','interest','stamp','fee','payment','refund')));
CREATE TRIGGER card_lines_ro BEFORE UPDATE ON card_lines BEGIN SELECT RAISE(ABORT,'immutable'); END;

-- Dinheiro: derivadas
CREATE TABLE categories (name TEXT PRIMARY KEY, sort INTEGER NOT NULL, builtin INTEGER NOT NULL DEFAULT 0);
CREATE TABLE expense_rules (key TEXT PRIMARY KEY, category TEXT REFERENCES categories(name) ON UPDATE CASCADE,
  need TEXT CHECK (need IN ('','essential','flexible')), note TEXT, tag TEXT, skip INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE expenses (id TEXT PRIMARY KEY, date TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  category TEXT REFERENCES categories(name) ON UPDATE CASCADE, label TEXT, need TEXT NOT NULL DEFAULT ''
  CHECK (need IN ('','essential','flexible')), note TEXT,
  source TEXT NOT NULL CHECK (source IN ('bank','card','coverflex','manual')),
  auto INTEGER NOT NULL DEFAULT 0, motivo TEXT, merchant_key TEXT,
  raw_table TEXT CHECK (raw_table IN ('bank_lines','card_lines')), raw_id TEXT,   -- origem bruta (nulo em manual)
  charge_kind TEXT CHECK (charge_kind IN ('interest','stamp','fee')),
  inst_of INTEGER, inst_n INTEGER, inst_left INTEGER, inst_last INTEGER,
  rev INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  month TEXT GENERATED ALWAYS AS (substr(date,1,7)) STORED);
CREATE INDEX expenses_month_cat ON expenses(month, category);
CREATE INDEX expenses_key ON expenses(merchant_key);
CREATE INDEX expenses_review ON expenses(auto) WHERE auto = 1;
CREATE TABLE income (id TEXT PRIMARY KEY, date TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('salary','coverflex','transfer','refund','tax','interest','other')),
  merchant_key TEXT, ref TEXT, note TEXT, source TEXT, skip INTEGER NOT NULL DEFAULT 0, raw_id TEXT,
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL,
  month TEXT GENERATED ALWAYS AS (substr(date,1,7)) STORED);
CREATE INDEX income_month ON income(month);
CREATE TABLE income_rules (pattern TEXT PRIMARY KEY, action TEXT NOT NULL CHECK (action IN ('not_income')),
  updated_at TEXT NOT NULL);   -- substitui o regex NOT_INCOME com nomes próprios

-- Carro
CREATE TABLE car_fuel (id TEXT PRIMARY KEY, date TEXT NOT NULL, odometer_km INTEGER NOT NULL CHECK (odometer_km >= 0),
  liters REAL NOT NULL CHECK (liters > 0 AND liters < 1000), total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  full INTEGER NOT NULL, fuel_level_pct INTEGER, station TEXT, note TEXT,
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);       -- pricePerL é calculado, não guardado
CREATE TABLE car_service (id TEXT PRIMARY KEY, date TEXT NOT NULL, odometer_km INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL, cost_cents INTEGER, next_km INTEGER, next_date TEXT, note TEXT,
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE car_status (id TEXT PRIMARY KEY, date TEXT NOT NULL, odometer_km INTEGER NOT NULL,
  fuel_level_pct INTEGER, dash_range_km INTEGER, dash_avg_l100 REAL, note TEXT,
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE car_prices (station_id TEXT NOT NULL, date TEXT NOT NULL, price_milli INTEGER NOT NULL,
  seen_at TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('app','cron','legacy')),
  PRIMARY KEY (station_id, date));
CREATE TABLE car_tolls (id TEXT PRIMARY KEY, date TEXT NOT NULL, time TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('toll','parking','street','fee','other')), entry TEXT, exit TEXT,
  exit_date TEXT, exit_time TEXT, amount_cents INTEGER NOT NULL, discount_cents INTEGER, vat_cents INTEGER,
  operator TEXT, pay_date TEXT, approx INTEGER NOT NULL DEFAULT 0, single INTEGER NOT NULL DEFAULT 0,
  month TEXT GENERATED ALWAYS AS (substr(date,1,7)) STORED);
CREATE INDEX car_tolls_month ON car_tolls(month);

-- Saúde
CREATE TABLE health_members (id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK (length(name) <= 40),
  kind TEXT NOT NULL CHECK (kind IN ('human','pet')), species TEXT, sex TEXT, birth TEXT, notes TEXT,
  rev INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE TABLE health_measures (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES health_members(id) ON DELETE CASCADE,
  metric TEXT NOT NULL CHECK (metric IN ('weight','height')), value REAL NOT NULL, date TEXT NOT NULL,
  updated_at TEXT NOT NULL, UNIQUE (member_id, metric, date));
CREATE TABLE health_exams (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES health_members(id) ON DELETE CASCADE,
  date TEXT NOT NULL, issued TEXT, lab TEXT, place TEXT, episode TEXT, notes TEXT, file_id TEXT, updated_at TEXT NOT NULL);
CREATE TABLE health_results (id TEXT PRIMARY KEY, exam_id TEXT NOT NULL REFERENCES health_exams(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL, test TEXT NOT NULL, date TEXT NOT NULL, value REAL, cmp TEXT CHECK (cmp IN ('<','>')),
  text TEXT, unit TEXT, low REAL, high REAL, high_excl INTEGER, ref_text TEXT, flag TEXT CHECK (flag IN ('ok','high','low')));
CREATE INDEX health_results_test ON health_results(member_id, test, date);
CREATE TABLE files (id TEXT PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE, mime TEXT NOT NULL, size INTEGER NOT NULL,
  storage TEXT NOT NULL CHECK (storage IN ('r2','d1')), r2_key TEXT, blob BLOB, created_at TEXT NOT NULL);
  -- blob só se Q2 = sem R2 (limite 2 MB por valor no D1)

-- Documentos
CREATE TABLE merchants (nif TEXT PRIMARY KEY CHECK (length(nif) = 9), name TEXT, category TEXT, updated_at TEXT NOT NULL);
CREATE TABLE people (nif TEXT PRIMARY KEY, name TEXT, updated_at TEXT NOT NULL);
CREATE TABLE fiscal_docs (id TEXT PRIMARY KEY,          -- NIF-ATCUD (ou NIF + número, como no v1)
  nif TEXT NOT NULL, buyer_nif TEXT, date TEXT NOT NULL, doc_type TEXT, number TEXT, atcud TEXT,
  total_net_cents INTEGER, total_vat_cents INTEGER, total_cents INTEGER NOT NULL,
  check_result TEXT CHECK (check_result IN ('ok','diff')), sector TEXT, issuer_name TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
  from_qr INTEGER NOT NULL DEFAULT 0, from_efatura INTEGER NOT NULL DEFAULT 0, raw_qr TEXT,
  updated_at TEXT NOT NULL, month TEXT GENERATED ALWAYS AS (substr(date,1,7)) STORED);
CREATE INDEX fiscal_docs_nif ON fiscal_docs(nif); CREATE INDEX fiscal_docs_month ON fiscal_docs(month);
CREATE TABLE receipts (id TEXT PRIMARY KEY, store TEXT NOT NULL, branch TEXT, date TEXT NOT NULL, time TEXT, doc TEXT,
  gross_cents INTEGER, savings_cents INTEGER, paid_cents INTEGER NOT NULL, payment TEXT, card_last4 TEXT, card_type TEXT,
  n_lines INTEGER, check_result TEXT, file TEXT,
  source TEXT NOT NULL CHECK (source IN ('pdf','transcript','qr-ocr')),
  fiscal_doc_id TEXT REFERENCES fiscal_docs(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL, month TEXT GENERATED ALWAYS AS (substr(date,1,7)) STORED);
CREATE INDEX receipts_month ON receipts(month, store);
CREATE TABLE receipt_lines (id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('item','deposit','discount')), name TEXT NOT NULL,
  pkey TEXT, section TEXT, flag TEXT, vat_bp INTEGER, qty REAL, weight_kg REAL, unit_cents INTEGER,
  gross_cents INTEGER, discount_cents INTEGER, net_cents INTEGER NOT NULL, category TEXT,
  need TEXT CHECK (need IN ('','essential','flexible')), auto INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
CREATE INDEX receipt_lines_pkey ON receipt_lines(pkey); CREATE INDEX receipt_lines_receipt ON receipt_lines(receipt_id);

-- Vínculos: uma tabela, um motor
CREATE TABLE links (id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('receipt','fiscal_doc','fuel','card_payment','toll')),
  doc_table TEXT NOT NULL, doc_id TEXT NOT NULL,             -- receipts | fiscal_docs | car_fuel | card_lines | car_tolls
  target_table TEXT NOT NULL, target_id TEXT NOT NULL,       -- expenses | bank_lines
  rule TEXT NOT NULL,                                        -- perfil do motor (receipt, efatura-wide, …) ou 'manual'
  confidence REAL NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  confirmed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, created_by TEXT,
  UNIQUE (doc_table, doc_id));                               -- um documento → no máximo um alvo
CREATE INDEX links_target ON links(target_table, target_id);
-- unicidade por família no alvo (mercado: receipt e fiscal_doc não disputam o mesmo gasto) fica no motor + teste
