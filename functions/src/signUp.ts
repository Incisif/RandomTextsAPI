import { NextFunction, Request, Response } from "express";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;

const isText = (value: unknown, max: number, min = 1): value is string =>
  typeof value === "string" &&
  value.trim().length >= min &&
  value.length <= max;

/**
 * Names the first invalid field of a sign-up body, or null. A Google account
 * has no password, and may have no last name.
 */
export const findInvalidField = (body: any): string | null => {
  if (typeof body !== "object" || body === null) return "body";
  const { email, firstName, lastName, password, profilePictureUrl } = body;
  const google = body.signInMethod === "google";

  if (!google && body.signInMethod !== "standard") return "signInMethod";
  if (!isText(email, 254) || !EMAIL.test(email)) return "email";
  if (google) {
    if (firstName && !isText(firstName, 100)) return "firstName";
    if (lastName && !isText(lastName, 100)) return "lastName";
  } else {
    if (!isText(firstName, 100)) return "firstName";
    if (!isText(lastName, 100)) return "lastName";
    if (!isText(password, 128, PASSWORD_MIN)) return "password";
  }
  if (
    profilePictureUrl &&
    (!isText(profilePictureUrl, 2048) ||
      !profilePictureUrl.startsWith("https://"))
  ) {
    return "profilePictureUrl";
  }
  return null;
};

interface Limits {
  windowMs: number;
  perIp: number;
  total: number;
}

/**
 * Limits the calls per IP address, and in total. Each instance counts on its
 * own: with `maxInstances`, the real ceiling is `total` times that number.
 * The limit per IP leaves room for a whole class behind one address.
 */
export const limitCalls = ({ windowMs, perIp, total }: Limits) => {
  let calls = new Map<string, number>();
  let count = 0;
  let resetAt = 0;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (now >= resetAt) {
      calls = new Map();
      count = 0;
      resetAt = now + windowMs;
    }

    const ip = req.ip ?? "";
    const fromIp = calls.get(ip) ?? 0;
    if (fromIp >= perIp || count >= total) {
      res.set("Retry-After", String(Math.ceil((resetAt - now) / 1000)));
      res.status(429).send("Too many requests");
      return;
    }
    calls.set(ip, fromIp + 1);
    count += 1;
    next();
  };
};
