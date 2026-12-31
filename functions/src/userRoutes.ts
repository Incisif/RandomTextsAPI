/* eslint-disable new-cap */
import { NextFunction, Request, Response, Router } from "express";
import { UpdateRequest, getAuth } from "firebase-admin/auth";
import { FieldValue, Firestore } from "firebase-admin/firestore";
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
  readProgress,
} from "./progress";
import { parseSessionStats } from "./sessionStats";
import { deleteAccount } from "./deleteAccount";
import { findInvalidField, limitCalls } from "./signUp";

const createUserRoutes = (db: Firestore) => {
  const router = Router();

  const validateUserFields = (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    const invalidField = findInvalidField(req.body);
    if (invalidField) {
      res.status(400).send(`Invalid field: ${invalidField}`);
      return;
    }
    next();
  };

  const limitSignUps = limitCalls({
    windowMs: 60 * 60 * 1000,
    perIp: 40,
    total: 100,
  });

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
    limitSignUps,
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
          const userRecord = await getAuth().createUser({
            email,
            password,
            displayName: `${firstName} ${lastName}`,
          });

          // Store additional details in Firestore
          try {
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
          } catch (error) {
            // Without its document the account would be unusable, and its
            // email taken for good.
            await getAuth().deleteUser(userRecord.uid);
            throw error;
          }
        } else if (signInMethod === "google") {
          // Utilisateur déjà créé via Google SignIn
          // Enregistrer les détails dans Firestore
          const user = await db.collection("users").add({
            uid,
            email,
            // Firestore refuses undefined values.
            firstName: firstName || null,
            lastName: lastName || null,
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
        const code = (error as { code?: string }).code;
        if (code === "auth/email-already-exists") {
          return res.status(409).send("User already exists");
        }
        if (code === "auth/invalid-email") {
          return res.status(400).send("Invalid field: email");
        }
        console.error("createUser failed", error);
        return res.status(500).send("Sign-up failed");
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
          const updateData: UpdateRequest = {};
          if (password) updateData.password = password;
          if (updatedFields.email) updateData.email = updatedFields.email;
          // The document ID is not the Firebase Auth uid.
          await getAuth().updateUser(user.data()?.uid, updateData);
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
        // The document ID is not the uid, which identifies everything else.
        const uid = (await userRef.get()).data()?.uid;
        if (uid) await deleteAccount(db, uid);
        await userRef.delete();
        res.status(200).send("User deleted successfully");
      } catch (error: unknown) {
        console.error("deleteUser failed", error);
        res.status(500).send("Deletion failed");
      }
    }
  );

  // Users delete their own account
  router.delete(
    "/account/:uid",
    requireAuth,
    requireSameUid,
    async (req: Request, res: Response) => {
      try {
        await deleteAccount(db, req.params.uid);
        res.status(204).send();
      } catch (error: unknown) {
        console.error("deleteAccount failed", error);
        res.status(500).send("Deletion failed");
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
          sessionStats: FieldValue.arrayUnion(sessionStats),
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
