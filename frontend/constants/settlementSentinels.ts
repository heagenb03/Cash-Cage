/**
 * `SettlementResult.error` when the server answered but rejected the request (no
 * settlements, `rejected` not false; e.g. imbalance over tolerance). A retry cannot
 * change the answer, so the summary banner offers none. Kept in its own module so
 * utils can read it without importing settlementService (bug-811).
 */
export const SERVER_REJECTED_SENTINEL = 'server-rejected';
