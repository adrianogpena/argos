-- Open Banking (Enable Banking): conexão do banco e estado da sincronização automática dos Gastos.
-- bank_links: uma linha por sessão autorizada no banco (vale até ~179 dias; depois é preciso reautorizar).
-- accounts: JSON [{uid, label, kind}] sem IBAN completo.
CREATE TABLE bank_links (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  bank TEXT NOT NULL,
  accounts TEXT NOT NULL CHECK (json_valid(accounts)),
  valid_until TEXT NOT NULL,
  cursor TEXT,
  last_sync_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

-- bank_auth: estado de uma autorização em andamento (uso único, curta duração; protege o retorno do banco).
CREATE TABLE bank_auth (
  state TEXT PRIMARY KEY,
  bank TEXT NOT NULL,
  since TEXT,
  expires_at TEXT NOT NULL
);
