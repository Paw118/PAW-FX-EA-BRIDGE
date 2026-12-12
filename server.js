/**
 * PAW FX EA BRIDGE — API blueprint (Node.js / Express)
 * This is a secure-by-design starter skeleton, NOT a live trading server.
 * Add a real database, authentication provider, TLS termination, rate limits,
 * audit storage, and reviewed MT4/MT5 adapters before deployment.
 */
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
app.use(helmet());
app.use(express.json({ limit: "32kb" }));
app.use(cors({ origin: process.env.ALLOWED_ORIGIN?.split(",") || false }));

const PORT = process.env.PORT || 8080;
const API_KEY = process.env.BRIDGE_API_KEY;
if (!API_KEY) console.warn("BRIDGE_API_KEY missing: bridge endpoints must remain disabled.");

const state = {
  terminals: new Map(),
  risk: new Map(),
  commands: new Map(),
  emergencyStop: true // fail-safe: trading starts disabled
};

function requireBridgeKey(req, res, next) {
  const supplied = req.header("x-bridge-key") || "";
  if (!API_KEY || supplied.length !== API_KEY.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(API_KEY))) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}
function audit(event, details = {}) {
  // Replace with append-only durable audit log in production.
  console.log(JSON.stringify({ at: new Date().toISOString(), event, details }));
}
function validSymbol(s) { return typeof s === "string" && /^[A-Z0-9._-]{3,20}$/.test(s); }

app.get("/health", (_req, res) => res.json({ ok: true, service: "paw-fx-ea-bridge", tradingEnabled: false }));

// Terminal heartbeat and status. The EA should call this periodically.
app.post("/api/bridge/heartbeat", requireBridgeKey, (req, res) => {
  const { terminalId, platform, accountId, balance, equity } = req.body || {};
  if (!terminalId || !["MT4", "MT5"].includes(platform)) return res.status(400).json({ error: "invalid_terminal" });
  const item = { terminalId, platform, accountId: String(accountId || ""), balance: Number(balance || 0),
    equity: Number(equity || 0), lastSeen: Date.now(), connected: true };
  state.terminals.set(terminalId, item);
  res.json({ ok: true, terminal: item, emergencyStop: state.emergencyStop, commands: [] });
});

// Web dashboard sends control requests here after user authentication/authorization is added.
app.post("/api/control/emergency-stop", requireBridgeKey, (req, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== "boolean") return res.status(400).json({ error: "enabled_boolean_required" });
  state.emergencyStop = enabled;
  audit("emergency_stop_changed", { enabled });
  res.json({ ok: true, emergencyStop: state.emergencyStop });
});

app.put("/api/control/risk", requireBridgeKey, (req, res) => {
  const { terminalId, riskPercent, maxOpenPositions, dailyLossPercent, requireSL, requireTP } = req.body || {};
  if (!terminalId || !(riskPercent >= 0.1 && riskPercent <= 2) ||
      !(maxOpenPositions >= 1 && maxOpenPositions <= 10) ||
      !(dailyLossPercent >= 1 && dailyLossPercent <= 5) ||
      typeof requireSL !== "boolean" || typeof requireTP !== "boolean") {
    return res.status(400).json({ error: "risk_settings_out_of_range" });
  }
  const settings = { riskPercent, maxOpenPositions, dailyLossPercent, requireSL, requireTP };
  state.risk.set(terminalId, settings);
  audit("risk_settings_changed", { terminalId, settings });
  res.json({ ok: true, settings });
});

// Queue an order intent; a real adapter must re-check account ownership, market state,
// spread, margin, daily loss, position cap, SL/TP and idempotency before execution.
app.post("/api/control/order-intents", requireBridgeKey, (req, res) => {
  if (state.emergencyStop) return res.status(423).json({ error: "emergency_stop_active" });
  const { terminalId, symbol, side, volume, stopLoss, takeProfit, idempotencyKey } = req.body || {};
  if (!terminalId || !validSymbol(symbol) || !["BUY", "SELL"].includes(side) ||
      !(Number.isFinite(volume) && volume > 0 && volume <= 10) ||
      !(Number.isFinite(stopLoss) && stopLoss > 0) ||
      !(Number.isFinite(takeProfit) && takeProfit > 0) ||
      typeof idempotencyKey !== "string" || idempotencyKey.length < 12) {
    return res.status(400).json({ error: "invalid_order_intent" });
  }
  const prior = state.commands.get(idempotencyKey);
  if (prior) return res.status(200).json({ ok: true, duplicate: true, command: prior });
  const command = { id: crypto.randomUUID(), terminalId, symbol, side, volume, stopLoss, takeProfit,
    status: "PENDING_ADAPTER_REVIEW", createdAt: new Date().toISOString() };
  state.commands.set(idempotencyKey, command);
  audit("order_intent_received", { id: command.id, terminalId, symbol, side, volume });
  res.status(202).json({ ok: true, command });
});

app.get("/api/bridge/commands", requireBridgeKey, (req, res) => {
  const terminalId = String(req.query.terminalId || "");
  const pending = [...state.commands.values()].filter(c => c.terminalId === terminalId && c.status === "PENDING_ADAPTER_REVIEW");
  res.json({ commands: pending, emergencyStop: state.emergencyStop });
});

app.listen(PORT, () => console.log(`PAW FX EA BRIDGE API listening on ${PORT}`));
