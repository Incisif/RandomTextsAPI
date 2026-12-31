/* eslint-disable new-cap */
import { NextFunction, Request, Response, Router } from "express";
import * as admin from "firebase-admin";
import { checkAdmin } from "./checkAdmin";
import {
  AuthenticatedRequest,
  requireAuth,
  requireSameEmail,
  requireSameUid,
} from "./auth";
import {
  addProgress,
  parseProgress,
  progressRef,
  readProgress,
} from "./progress";
import { parseSessionStats } from "./sessionStats";

const createUserRoutes = (db: admin.firestore.Firestore) => {
  const router = Router();

  // eslint-disable-next-line @typescript-eslint/ban-types
  // Middleware for validating user fields
  const validateUserFields = (req: Request, res: Response, next: Function) => {
    const { email, firstName, lastName, password, signInMethod } = req.body;

    const missingFields: string[] = [];

    if (!email) missingFields.push("email");
    if (!firstName) missingFields.push("firstName");
    if (!lastName) missingFields.push("lastName");
    if (signInMethod === "standard" && !password)
      missingFields.push("password");

    if (missingFields.length > 0) {
      return res
        .status(400)
        .send(`Missing fields: ${missingFields.join(", ")}`);
    }

    return next();
  };

  // Google accounts already exist in Firebase Auth: the caller must prove it
  // owns the account, and uid and email come from the token, not the body.
  const authenticateGoogleSignUp = (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (req.body.signInMethod !== "google") return next();

    return requireAuth(req, res, () => {
      if (!req.user?.email) {
        res.status(403).send("The token has no email");
        return;
      }
      req.body.uid = req.user.uid;
      req.body.email = req.user.email;
      next();
    });
  };

  // Create a new user with mandatory fields and hashed password
  router.post(
    "/createUser",
    authenticateGoogleSignUp,
    validateUserFields,
    async (req: Request, res: Response) => {
      const {
        email,
        firstName,
        lastName,
        password,
        profilePictureUrl,
        signInMethod,
        uid,
      } = req.body;

      try {
        //check if user already exists
        const existingUserSnapshot = await db
          .collection("users")
          .where("email", "==", email)
          .get();
        if (!existingUserSnapshot.empty) {
          // User already exists
          return res.status(409).send("User already exists");
        }

        if (signInMethod === "standard") {
          //User created with email and password
          const userRecord = await admin.auth().createUser({
            email,
            password,
            displayName: `${firstName} ${lastName}`,
          });

          // Store additional details in Firestore
          const user = await db.collection("users").add({
            uid: userRecord.uid,
            email,
            firstName,
            lastName,
            profilePictureUrl: profilePictureUrl || null,
            role: "user",
            sessionStats: [],
          });

          return res.status(201).send(`User created with ID: ${user.id}`);
        } else if (signInMethod === "google") {
          // Utilisateur déjà créé via Google SignIn
          // Enregistrer les détails dans Firestore
          const user = await db.collection("users").add({
            uid,
            email,
            firstName,
            lastName,
            profilePictureUrl: profilePictureUrl || null,
            role: "user",
            // Ajouter d'autres champs si nécessaire
          });

          return res.status(201).send(`User created with ID: ${user.id}`);
        } else {
          // Gérer le cas où signInMethod n'est pas 'standard' ou 'google'
          return res.status(400).send("Invalid sign-in method");
        }
      } catch (error) {
        if (error instanceof Error) {
          return res.status(400).send(error.message);
        } else {
          return res.status(400).send("An unknown error occurred");
        }
      }
    }
  );

  // Get a user by ID
  router.get(
    "/getUser/:id",
    checkAdmin,
    async (req: Request, res: Response) => {
      const { id } = req.params;

      try {
        const user = await db.collection("users").doc(id).get();
        if (!user.exists) {
          res.status(404).send("User not found");
          return;
        }
        res.status(200).send(user.data());
      } catch (error: unknown) {
        if (error instanceof Error) {
          res.status(400).send(error.message);
        } else {
          res.status(400).send("An unknown error occurred");
        }
      }
    }
  );

  // Update a user by ID using PATCH for partial updates
  router.patch(
    "/updateUser/:id",
    checkAdmin,
    async (req: Request, res: Response) => {
      const { id } = req.params;
      // The password only goes to Firebase Auth, never to Firestore.
      const { password, ...updatedFields } = req.body;

      try {
        const userRef = db.collection("users").doc(id);
        const user = await userRef.get();
        if (!user.exists) {
          res.status(404).send("User not found");
          return;
        }

        // Mise à jour de l'utilisateur dans Firebase (pour les champs pris en charge)
        if (password || updatedFields.email) {
          const updateData: admin.auth.UpdateRequest = {};
          if (password) updateData.password = password;
          if (updatedFields.email) updateData.email = updatedFields.email;
          // The document ID is not the Firebase Auth uid.
          await admin.auth().updateUser(user.data()?.uid, updateData);
        }

        // Mise à jour des champs supplémentaires dans Firestore
        if (Object.keys(updatedFields).length > 0) {
          await userRef.update(updatedFields);
        }

        res.status(200).send("User updated successfully");
      } catch (error: unknown) {
        if (error instanceof Error) {
          res.status(400).send(error.message);
        } else {
          res.status(400).send("An unknown error occurred");
        }
      }
    }
  );

  // Delete a user by ID
  router.delete(
    "/deleteUser/:id",
    checkAdmin,
    async (req: Request, res: Response) => {
      const { id } = req.params;

      try {
        const userRef = db.collection("users").doc(id);
        // The document ID is not the uid, which identifies the progress.
        const uid = (await userRef.get()).data()?.uid;
        if (uid) await progressRef(db, uid).delete();
        await userRef.delete();
        res.status(200).send("User deleted successfully");
      } catch (error: unknown) {
        if (error instanceof Error) {
          res.status(400).send(error.message);
        } else {
          res.status(400).send("An unknown error occurred");
        }
      }
    }
  );

  router.get("/userExists/:email", requireAuth, requireSameEmail, async (req: Request, res: Response) => {
    const { email } = req.params;

    try {
      const userSnapshot = await db
        .collection("users")
        .where("email", "==", email)
        .get();

      if (!userSnapshot.empty) {
        res.status(200).json({ exists: true });
      } else {
        res.status(404).send("User not found");
      }
    } catch (error) {
      if (error instanceof Error) {
        res.status(400).send(error.message);
      } else {
        res.status(400).send("An unknown error occurred");
      }
    }
  });

  router.put(
    "/updateSessionStats/:uid",
    requireAuth,
    requireSameUid,
    async (req: Request, res: Response) => {
      const { uid } = req.params;
      const sessionStats = parseSessionStats(req.body.sessionStats);
      if (!sessionStats) {
        res.status(400).json({ message: "Invalid sessionStats" });
        return;
      }

      try {
        const usersRef = db.collection("users");
        const querySnapshot = await usersRef.where("uid", "==", uid).get();

        if (querySnapshot.empty) {
          res.status(404).json({ message: "User not found" });
          return;
        }

        const userDocRef = querySnapshot.docs[0].ref;

        await userDocRef.update({
          sessionStats: admin.firestore.FieldValue.arrayUnion(sessionStats),
        });

        res.status(200).json({ message: "Session stats updated successfully" });
      } catch (error) {
        console.error("Error updating session stats:", error);
        res
          .status(500)
          .json({
            error:
              error instanceof Error
                ? error.message
                : "An unknown error occurred",
          });
      }
    }
  );

  // Get session stats for a user by ID
  router.get("/getSessionStats/:uid", requireAuth, requireSameUid, async (req: Request, res: Response) => {
    const { uid } = req.params;
  
    try {
      const usersRef = db.collection("users");
      const querySnapshot = await usersRef.where("uid", "==", uid).get();
  
      if (querySnapshot.empty) {
        return res.status(404).send("User not found");
      }
  
      const userData = querySnapshot.docs[0].data();
      if (userData?.sessionStats) {
        return res.status(200).json(userData.sessionStats);
      } else {
        return res.status(404).send("Session stats not found for this user");
      }
    } catch (error: unknown) {
      if (error instanceof Error) {
        return res.status(400).send(error.message);
      } else {
        return res.status(400).send("An unknown error occurred");
      }
    }
  });

  // Progress in the lessons: stars, open lessons and past sessions
  router.get(
    "/progress/:uid",
    requireAuth,
    requireSameUid,
    async (req: Request, res: Response) => {
      try {
        res.status(200).json(await readProgress(db, req.params.uid));
      } catch (error) {
        console.error("Error reading progress:", error);
        res.status(500).json({ message: "Progress could not be read" });
      }
    }
  );

  // Adds the progress of one device to the account, without erasing anything
  router.put(
    "/progress/:uid",
    requireAuth,
    requireSameUid,
    async (req: Request, res: Response) => {
      const progress = parseProgress(req.body);
      if (!progress) {
        res.status(400).json({ message: "Invalid progress" });
        return;
      }

      try {
        await addProgress(db, req.params.uid, progress);
        res.status(200).json({ message: "Progress saved successfully" });
      } catch (error) {
        console.error("Error saving progress:", error);
        res.status(500).json({ message: "Progress could not be saved" });
      }
    }
  );

  return router;
};
export default createUserRoutes;
