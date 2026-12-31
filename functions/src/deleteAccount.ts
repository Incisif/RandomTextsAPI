import { getAuth } from "firebase-admin/auth";
import { Firestore } from "firebase-admin/firestore";
import { progressRef } from "./progress";

/**
 * Deletes everything about a user: progress, documents, then the Firebase
 * Auth account. The account goes last: if a step fails, the user can still
 * sign in and try again.
 */
export const deleteAccount = async (
  db: Firestore,
  uid: string
): Promise<void> => {
  await progressRef(db, uid).delete();

  const users = await db.collection("users").where("uid", "==", uid).get();
  await Promise.all(users.docs.map((user) => user.ref.delete()));

  try {
    await getAuth().deleteUser(uid);
  } catch (error) {
    // Already gone: that's the wanted result.
    if ((error as { code?: string }).code !== "auth/user-not-found") {
      throw error;
    }
  }
};
