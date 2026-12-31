import { Request, Response, NextFunction } from "express";
import { DecodedIdToken, getAuth } from "firebase-admin/auth";

export interface AuthenticatedRequest extends Request {
  user?: DecodedIdToken;
}

const BEARER_PREFIX = /^Bearer +/i;

/**
 * Requires a valid Firebase ID token (`Authorization: Bearer <token>`) and
 * exposes its content in `req.user`. Answers 401 otherwise.
 */
export const requireAuth = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const header = req.headers.authorization;
  if (!header || !BEARER_PREFIX.test(header)) {
    res.status(401).send("Authentication required");
    return;
  }

  try {
    req.user = await getAuth()
      .verifyIdToken(header.replace(BEARER_PREFIX, ""));
  } catch (error) {
    res.status(401).send("Invalid or expired token");
    return;
  }
  next();
};

/** Requires the token's uid to be the `:uid` of the URL. Use after requireAuth. */
export const requireSameUid = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user || req.user.uid !== req.params.uid) {
    res.status(403).send("Forbidden");
    return;
  }
  next();
};

/** Requires the token's email to be the `:email` of the URL. Use after requireAuth. */
export const requireSameEmail = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void => {
  const tokenEmail = req.user?.email;
  // Firebase lowercases emails, the URL may not.
  if (
    !tokenEmail ||
    tokenEmail.toLowerCase() !== req.params.email.toLowerCase()
  ) {
    res.status(403).send("Forbidden");
    return;
  }
  next();
};
