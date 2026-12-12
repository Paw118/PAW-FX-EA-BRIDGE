# Backend Blueprint — PAW FX EA BRIDGE

## Scope
Central control model C: dashboard controls the EA fleet; backend authenticates users and terminals; MT4/MT5 EAs poll/heartbeat and report positions; backend validates and queues commands; EA performs a final local safety check before execution.

## Current status
This folder is an API architecture skeleton only. It is not production-ready and intentionally does not connect to a broker or execute orders. In-memory maps are temporary and reset on restart. `emergencyStop` starts enabled (fail-safe).

## Run locally
```bash
npm install
cp .env.example .env
# Set a long random BRIDGE_API_KEY
npm run dev
```
Test health: `GET http://localhost:8080/health`.

## Proposed flow
1. User signs in through a real auth service; backend issues short-lived session/JWT with role and account ownership.
2. Terminal is enrolled with a one-time pairing token; do not use a shared static key for multiple customers in production.
3. EA sends heartbeat and account/position snapshots over TLS.
4. Dashboard requests ON/OFF, risk changes, or order intent.
5. Backend checks permission, terminal ownership, emergency-stop state, risk limits, idempotency, trading session, and account-level constraints.
6. EA fetches signed/authorized commands and checks spread, symbol, volume step, stop distance, margin, and current positions locally.
7. EA reports accepted/rejected/executed result; backend persists audit trail and updates dashboard via WebSocket/SSE.

## Required production controls
- PostgreSQL (or equivalent) with migrations; Redis/queue for commands and presence.
- Per-user/per-terminal credentials, hashed pairing tokens, rotation and revocation.
- HTTPS/WSS only; secrets in secret manager; never in browser JS/localStorage.
- AuthZ on every route: user owns account and terminal; admin roles separated.
- Rate limiting, schema validation, CSRF protections for cookie sessions, CORS allowlist.
- Append-only audit log for every setting, command, acknowledgement and execution.
- Global and per-account kill switch; fail-closed if heartbeat/backend unavailable.
- Hard caps for risk, volume, open positions and daily drawdown; reject missing SL/TP when required.
- Idempotency keys and duplicate-command protection.
- Demo account first, then independent code review and broker-specific validation.

## Proposed API expansion
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`
- `POST /api/terminals/pair`, `DELETE /api/terminals/:id`
- `POST /api/bridge/heartbeat`, `POST /api/bridge/snapshot`
- `GET /api/accounts`, `GET /api/positions`, `GET /api/history`
- `PUT /api/control/risk`, `POST /api/control/emergency-stop`
- `POST /api/control/ea-state` (enable/disable)
- `POST /api/control/order-intents`, `GET /api/bridge/commands`
- `POST /api/bridge/command-result`

## EA adapter notes
MT4 and MT5 require separate MQL adapters because their APIs and order/position models differ. The EA must never blindly execute a browser request. Treat backend commands as intents, not authority: revalidate all constraints inside the EA and report exact broker response codes. A disable command should prevent new entries; emergency stop policy for existing positions (hold, close, or manage) must be explicitly configured and confirmed by the account owner.
