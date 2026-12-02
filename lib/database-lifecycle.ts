import type { DB } from "./db";
export type DatabaseLifecycle = {
  connection?: Promise<DB>;
  readiness?: Promise<void>;
  dispose?: () => Promise<void>;
};
// Rejected initialization is never retained as the result for later requests.
export async function initializeDatabase(
  state: DatabaseLifecycle,
  connect: () => Promise<DB>,
  verify: (db: DB) => Promise<void>,
) {
  if (!state.connection)
    state.connection = connect().catch((error) => {
      state.connection = undefined;
      state.readiness = undefined;
      throw error;
    });
  const db = await state.connection;
  if (!state.readiness)
    state.readiness = verify(db).catch((error) => {
      state.readiness = undefined;
      throw error;
    });
  await state.readiness;
  return db;
}
export async function disposeDatabase(state: DatabaseLifecycle) {
  const dispose = state.dispose;
  state.dispose = undefined;
  state.connection = undefined;
  state.readiness = undefined;
  if (dispose) await dispose();
}
