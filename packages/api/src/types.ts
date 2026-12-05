import type { Env } from './d1.js';

export type Vars = { deviceId: string; scope: string };
export type AppEnv = { Bindings: Env; Variables: Vars };
export type Clock = () => number;
