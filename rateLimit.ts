import { NextFunction, Request, Response } from "express";

export function createRateLimiter(windowMs: number, maxRequests: number) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || "unknown";
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({ error: "Too many requests. Please slow down." });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}
