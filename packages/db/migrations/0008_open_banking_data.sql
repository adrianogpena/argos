-- Open Banking: guarda tudo o que a API manda e separa o que veio da sincronização do que veio do extrato em PDF.

-- bank_line_raw: a transação como o banco mandou (todos os campos, IBAN só com os 4 últimos dígitos), uma por linha de bank_lines.
CREATE TABLE bank_line_raw (
  line_id TEXT PRIMARY KEY,
  fetched_at TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload))
);

-- bank_api_snapshots: dados da conta (`details`, uma vez) e saldos (`balances`, a cada sincronização).
CREATE TABLE bank_api_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id TEXT NOT NULL,
  account TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('details', 'balances')),
  fetched_at TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload))
);
CREATE INDEX bank_api_snapshots_account ON bank_api_snapshots(account, kind, fetched_at);

-- Gasto criado pela sincronização: o extrato em PDF do mês o absorve (herda categoria e vínculos) em vez de duplicar.
ALTER TABLE expenses ADD COLUMN origin TEXT CHECK (origin IS NULL OR origin = 'api');

-- Linhas que valem: onde a conta já tem extrato em PDF no mês, as linhas da sincronização ficam de lado (só conferência).
CREATE VIEW bank_lines_active AS
SELECT b.* FROM bank_lines b
WHERE COALESCE(b.file, '') <> 'open-banking'
   OR NOT EXISTS (
     SELECT 1 FROM bank_lines p
     WHERE p.stmt = b.stmt AND p.account = b.account AND COALESCE(p.file, '') <> 'open-banking'
   );
