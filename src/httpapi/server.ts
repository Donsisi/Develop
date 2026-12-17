import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { DenyAll, ForbiddenError, requireAuthz, type Authorizer } from "../authz/authz.js";
import {
  DEFAULT_POLICY,
  InvalidComplexityError,
  InvalidPolicyError,
  InvalidRankError,
  InvalidTierError,
  computeQuote,
  tierForRank,
} from "../modules/billing/pricing.js";
import {
  Connection,
  ConnectionEvent,
  DuplicateEventError,
  InvalidConnectionError,
  InvalidTransitionError,
} from "../modules/marketplace/connection.js";

const MAX_BODY_BYTES = "1mb";
const READINESS_TIMEOUT_MS = 2000;

export interface Check {
  name: string;
  fn: (signal: AbortSignal) => Promise<void>;
}

export interface ServerOptions {
  checks?: Check[];
  authorizer?: Authorizer;
}

function serializeBigInt(val: bigint): number | string {
  if (val <= BigInt(Number.MAX_SAFE_INTEGER) && val >= BigInt(Number.MIN_SAFE_INTEGER)) {
    return Number(val);
  }
  return val.toString();
}

function withTimeout(check: Check, ms: number): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return Promise.race([
    check.fn(controller.signal).finally(() => clearTimeout(timer)),
    new Promise<void>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true });
    }),
  ]);
}

export function createHandler(opts: ServerOptions = {}): Express {
  const checks = opts.checks ?? [];
  const authorizer = opts.authorizer ?? new DenyAll();
  const connections = new Map<string, Connection>();

  const app = express();
  app.disable("x-powered-by");

  // Baseline security headers matching core/internal/httpapi/server.go
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    // Allow root status endpoint to render inside the preview iframe while keeping strict CSP elsewhere.
    if (req.path === "/") {
      res.setHeader("Content-Security-Policy", "default-src 'none'");
    } else {
      res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    }
    next();
  });

  app.use(express.json({ limit: MAX_BODY_BYTES }));

  // Handle malformed JSON or oversized payload cleanly without leaking internals.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && "status" in err) {
      res.status(400).json({ error: "invalid json" });
      return;
    }
    if (typeof err === "object" && err !== null && "type" in err && (err as { type?: string }).type === "entity.too.large") {
      res.status(413).json({ error: "request entity too large" });
      return;
    }
    next(err);
  });

  app.get("/", (_req: Request, res: Response) => {
    res.status(200).json({
      service: "my-lawyer-core",
      status: "ok",
      runtime: "node-express",
      endpoints: {
        health: ["GET /healthz", "GET /readyz"],
        pricing: ["POST /api/v1/pricing/quote"],
        connections: [
          "GET /api/v1/connections",
          "POST /api/v1/connections",
          "GET /api/v1/connections/:id",
          "POST /api/v1/connections/:id/events",
        ],
        authz: ["POST /api/v1/authz/check"],
        notYetMigrated: [
          "/api/v1/cases",
          "/api/v1/lawyers",
          "/api/v1/documents",
          "/api/v1/messages",
        ],
      },
    });
  });

  // Operational endpoints
  app.get("/healthz", (_req: Request, res: Response) => {
    res.status(200).json({ status: "ok" });
  });
  app.all("/healthz", (_req: Request, res: Response) => {
    res.status(405).json({ error: "method not allowed" });
  });

  app.get("/readyz", async (_req: Request, res: Response) => {
    const failed: string[] = [];
    for (const c of checks) {
      try {
        await withTimeout(c, READINESS_TIMEOUT_MS);
      } catch {
        // Report which checks failed, never why: error text can leak internals.
        failed.push(c.name);
      }
    }
    if (failed.length > 0) {
      res.status(503).json({ status: "unavailable", failed });
      return;
    }
    res.status(200).json({ status: "ready" });
  });
  app.all("/readyz", (_req: Request, res: Response) => {
    res.status(405).json({ error: "method not allowed" });
  });

  // Fail-closed authorization check endpoint
  app.post("/api/v1/authz/check", async (req: Request, res: Response) => {
    const { subjectId, permission, resourceType, resourceId, atLeastAsFresh } = req.body ?? {};
    try {
      await requireAuthz(
        authorizer,
        { id: typeof subjectId === "string" ? subjectId : "" },
        typeof permission === "string" ? permission : "",
        {
          type: typeof resourceType === "string" ? resourceType : "",
          id: typeof resourceId === "string" ? resourceId : "",
        },
        typeof atLeastAsFresh === "string" ? { atLeastAsFresh } : undefined
      );
      res.status(200).json({ allowed: true });
    } catch (err) {
      if (err instanceof ForbiddenError) {
        res.status(403).json({ allowed: false, error: "authz: forbidden" });
        return;
      }
      res.status(500).json({ error: "internal error" });
    }
  });

  // Billing pricing quote endpoint (uses DEFAULT_POLICY unless a valid policy override is passed)
  app.post("/api/v1/pricing/quote", (req: Request, res: Response) => {
    const body = req.body ?? {};
    const complexity = Number(body.complexity);
    let tier = body.tier !== undefined ? Number(body.tier) : undefined;

    try {
      if (tier === undefined && body.rankScore !== undefined) {
        tier = tierForRank(DEFAULT_POLICY, Number(body.rankScore));
      }
      if (tier === undefined) {
        res.status(400).json({ error: "tier or rankScore is required" });
        return;
      }

      const quote = computeQuote(DEFAULT_POLICY, complexity, tier);
      res.status(200).json({
        complexity: quote.complexity,
        tier: quote.tier,
        base: serializeBigInt(quote.base),
        multiplierBPS: quote.multiplierBPS,
        rounded: serializeBigInt(quote.rounded),
        fee: serializeBigInt(quote.fee),
        clamped: quote.clamped,
      });
    } catch (err) {
      if (
        err instanceof InvalidComplexityError ||
        err instanceof InvalidTierError ||
        err instanceof InvalidRankError ||
        err instanceof InvalidPolicyError
      ) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "internal error" });
    }
  });

  // Marketplace offer-first connection state machine endpoints (in-memory Map)
  app.get("/api/v1/connections", (_req: Request, res: Response) => {
    res.status(200).json({
      connections: Array.from(connections.values()).map((c) => c.toJSON()),
    });
  });

  app.post("/api/v1/connections", (req: Request, res: Response) => {
    const { id, clientId, lawyerId, feeRial } = req.body ?? {};
    if (typeof id !== "string" || typeof clientId !== "string" || typeof lawyerId !== "string") {
      res.status(400).json({ error: "id, clientId, and lawyerId must be strings" });
      return;
    }
    if (connections.has(id)) {
      res.status(409).json({ error: "connection already exists" });
      return;
    }
    try {
      const conn = Connection.create(id, clientId, lawyerId, Number(feeRial));
      connections.set(conn.id, conn);
      res.status(201).json(conn.toJSON());
    } catch (err) {
      if (err instanceof InvalidConnectionError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "internal error" });
    }
  });

  app.get("/api/v1/connections/:id", (req: Request, res: Response) => {
    const conn = connections.get(String(req.params.id));
    if (!conn) {
      res.status(404).json({ error: "connection not found" });
      return;
    }
    res.status(200).json(conn.toJSON());
  });

  app.post("/api/v1/connections/:id/events", (req: Request, res: Response) => {
    const conn = connections.get(String(req.params.id));
    if (!conn) {
      res.status(404).json({ error: "connection not found" });
      return;
    }
    const event = req.body?.event as ConnectionEvent;
    if (!Object.values(ConnectionEvent).includes(event)) {
      res.status(400).json({ error: "invalid connection event" });
      return;
    }
    try {
      conn.apply(event);
      res.status(200).json(conn.toJSON());
    } catch (err) {
      if (err instanceof DuplicateEventError) {
        res.status(200).json({ ...conn.toJSON(), duplicate: true });
        return;
      }
      if (err instanceof InvalidTransitionError) {
        res.status(409).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "internal error" });
    }
  });

  // Planned modules from Architecture Blueprint (stubbed per migration guide)
  for (const prefix of ["/api/v1/cases", "/api/v1/lawyers", "/api/v1/documents", "/api/v1/messages"]) {
    app.all(prefix, (_req: Request, res: Response) => {
      res.status(501).json({ error: "Not yet migrated" });
    });
    app.all(`${prefix}/*splat`, (_req: Request, res: Response) => {
      res.status(501).json({ error: "Not yet migrated" });
    });
  }

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "not found" });
  });

  return app;
}
