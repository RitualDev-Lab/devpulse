import { createDatabaseHandle, type DatabaseBackend, type DatabaseHandle } from "./runtime-factory";

export { createDatabaseHandle, type DatabaseBackend, type DatabaseHandle };

const primaryHandle = createDatabaseHandle();

export const client = primaryHandle.client;
export const db = primaryHandle.db;
export const dbBackend = primaryHandle.backend;
export const storageMode = primaryHandle.storageMode;
export const rlsEnforced = primaryHandle.rlsEnforced;
