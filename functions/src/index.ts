import { onInit } from "firebase-functions";
import { onRequest } from "firebase-functions/https";
import { defineSecret } from "firebase-functions/params";
import * as admin from "firebase-admin";
import { Express } from "express";
import createApp from "./server";

// JSON key file of the service account, as downloaded from Google Cloud.
const serviceAccountKey = defineSecret("SERVICE_ACCOUNT_KEY");

let app: Express;

// Secrets can't be read while the code is analyzed for deployment, only once
// an instance starts.
onInit(() => {
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(serviceAccountKey.value())),
    databaseURL: "https://text-hub-api.firebaseio.com",
  });
  app = createApp(admin.firestore());
});

// 2nd gen function. The former 1st gen "api" can't be converted in place, so
// this one has its own name and both can run side by side: deploy with
// `--only functions:apiV2` until "api" is no longer used, otherwise the
// Firebase CLI offers to delete it.
export const apiV2 = onRequest({ secrets: [serviceAccountKey] }, (req, res) =>
  app(req, res)
);
