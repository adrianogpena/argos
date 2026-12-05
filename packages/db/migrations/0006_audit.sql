-- M12/M13: observabilidade. Tabelas fora do espelho do v1 (o sync nunca as grava nem apaga).
-- write_audit: uma linha por gravação aceita na API (sem corpo, sem valores). Retenção de 90 dias pelo Cron.
CREATE TABLE write_audit (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  device_id TEXT,
  scope TEXT,
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL
);
CREATE INDEX write_audit_at ON write_audit(at);

-- daily_stats: uma linha por dia UTC (UPSERT por requisição).
CREATE TABLE daily_stats (
  day TEXT PRIMARY KEY,
  requests INTEGER NOT NULL DEFAULT 0,
  writes INTEGER NOT NULL DEFAULT 0,
  errors4xx INTEGER NOT NULL DEFAULT 0,
  errors5xx INTEGER NOT NULL DEFAULT 0
);

-- job_runs: última execução de cada job do Cron.
CREATE TABLE job_runs (
  job TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  ok INTEGER NOT NULL,
  note TEXT
);
