/** Subconjunto do D1 que a API usa; o teste implementa com node:sqlite. */
export type Stmt = {
  bind(...values: unknown[]): Stmt;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
};
export type D1 = { prepare(sql: string): Stmt; batch(stmts: Stmt[]): Promise<unknown[]> };
export type Env = {
  DB: D1;
  BOOTSTRAP_TOKEN?: string | undefined;
  /** Open Banking (Enable Banking): secrets do Worker; sem eles a conexão fica desligada. */
  ENABLE_BANKING_APP_ID?: string | undefined;
  ENABLE_BANKING_PRIVATE_KEY?: string | undefined;
  SITE_URL?: string | undefined;
};
