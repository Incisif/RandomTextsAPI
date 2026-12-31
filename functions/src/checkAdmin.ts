import { Response, NextFunction } from "express";
import { getAuth } from "firebase-admin/auth";
import { AuthenticatedRequest } from "./auth";

/**
 * Verifies the Firebase ID token in the Authorization header of the request.
 * The token may be sent raw or prefixed with "Bearer ".
 * @async
 * @param {AuthenticatedRequest} req - The authenticated request object.
 * @throws {Error}If the ID token fails.
 * @return {Promise<void>}
 */
async function verifyToken(req: AuthenticatedRequest) {
  const idToken = req.headers.authorization?.replace(/^Bearer +/i, "");
  const decodedToken = await getAuth().verifyIdToken(idToken as string);
  req.user = decodedToken;
}

export const checkAdmin: (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => void = async (req, res, next) => {
  try {
    await verifyToken(req);
    if (req.user?.role === "admin") {
      next();
    } else {
      res.status(403).send("Admin access only");
    }
  } catch (error) {
    res.status(403).send("Unauthorized");
  }
};

export default checkAdmin;
