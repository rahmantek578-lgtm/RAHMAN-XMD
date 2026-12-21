# RAHMAN-XMD: 1,000+ session scaling plan

## Status

Design/staging document only. This branch must not be connected to the production Render service. The live `main` branch and its WhatsApp sessions remain untouched.

The current implementation is a single-process socket owner: `multiuser/server.js` keeps WhatsApp sockets in a process-local `Map`, restores only up to `MAX_ACTIVE_SESSIONS`, and `multiuser/store.js` uses one PostgreSQL advisory lock to elect exactly one instance. The application also clamps `MAX_ACTIVE_SESSIONS` to 50. Increasing an environment variable or adding identical web instances will therefore not create safe horizontal scaling.

## Target architecture

1. **Web/API service** — handles pairing requests, owner cookies, admin views, and public health checks. It does not open WhatsApp sockets.
2. **Session-worker services** — each worker owns a configurable, measured number of WhatsApp sockets. Workers register heartbeats and capacity in PostgreSQL.
3. **Durable session assignment** — PostgreSQL stores each session's worker assignment, lease expiry, state, and monotonically increasing fencing token. A session may have only one valid owner at a time.
4. **Private worker control channel** — the API sends pair/start/stop/status requests to the assigned worker through an authenticated private channel. Do not expose worker controls publicly.
5. **Encrypted auth persistence** — preserve the existing per-user encrypted credentials, but enforce single-writer ownership for every user's auth records. Never let two workers load the same credentials concurrently.
6. **Recovery and draining** — workers heartbeat; expired leases are recovered with fencing-token checks. During deploys, workers stop accepting new sessions, drain safely, persist credentials, and only then exit.
7. **Observability and admission control** — expose connected, connecting, reconnecting, failed, assigned, and available-capacity counts. Reject new pairings cleanly when measured capacity is exhausted; never advertise unlimited capacity.

## Data model additions (migration required)

- `rahman_session_workers`: worker_id, service_name, status, capacity, active_count, heartbeat_at, updated_at.
- `rahman_session_assignments`: user_id (unique), worker_id, state, lease_expires_at, fencing_token, updated_at.
- Index assignments by worker_id/state and lease_expires_at.
- All assignment changes must be transactional. Worker heartbeat and lease renewal must verify the current fencing token.

Do not add these tables to production until the worker protocol and migration are reviewed and tested on an isolated database.

## Implementation sequence

### Phase 1 — safe foundation
- Keep production `main` unchanged.
- Add migrations and repository tests for worker registration, capacity reservation, unique ownership, lease expiry, and fencing tokens.
- Add a worker process entry point with a private health/control interface.
- Add API-to-worker dispatch and remove direct socket creation from API routes only after the worker path is complete.

### Phase 2 — correctness and failure tests
- Test concurrent pairing requests for the same user.
- Kill/restart a worker and verify that credentials are not simultaneously loaded by a second worker.
- Test lease expiry, stale worker fencing, graceful deploy/drain, reconnect loops, and database outages.
- Verify that a worker restart does not erase or overwrite encrypted auth records.

### Phase 3 — measured capacity
- Run isolated load tests at 10, 25, 50, 100, 250, 500, then 1,000 test sessions.
- Measure CPU, memory, database connections, event-loop delay, reconnect rate, message latency, and storage I/O per session.
- Derive worker size and total service count from measured results; do not assume a fixed number of sessions per worker.
- Confirm the WhatsApp account/platform limits and operational rules before opening the service broadly.

### Phase 4 — controlled production migration
- Require a tested rollback plan and a maintenance window.
- Migrate a small opt-in cohort first, then increase gradually while monitoring.
- Do not move existing live sessions until ownership transfer and rollback have been proven in staging.
- Keep the current production deployment available for rollback until the new architecture is stable.

## Acceptance criteria

- No session has more than one active worker owner.
- No auth record is concurrently written by two workers.
- Worker loss recovers without losing stored credentials or creating duplicate sockets.
- API/admin reports actual measured capacity and session states.
- A 1,000-session staging run completes with documented resource measurements and acceptable reconnect/message latency.
- Production is not described as supporting 1,000 sessions until the above tests pass on production-equivalent infrastructure.

## Important constraints

“Unlimited” capacity cannot be guaranteed: compute, memory, database, network, WhatsApp platform behavior, and account-level restrictions are finite. The existing free single-instance deployment is not suitable evidence of 1,000-session capacity. This plan intentionally does not change production environment variables, deploy services, or restart any live WhatsApp connection.
