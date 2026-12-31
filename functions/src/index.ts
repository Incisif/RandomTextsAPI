import { onInit } from "firebase-functions";
import { onRequest } from "firebase-functions/https";
import { defineSecret } from "firebase-functions/params";
import { cert, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { Express } from "express";
import createApp from "./server";

// JSON key file of the service account, as downloaded from Google Cloud.
const serviceAccountKey = defineSecret("SERVICE_ACCOUNT_KEY");

let app: Express;

// Secrets can't be read while the code is analyzed for deployment, only once
// an instance starts.
onInit(() => {
  initializeApp({
    credential: cert(JSON.parse(serviceAccountKey.value())),
    databaseURL: "https://text-hub-api.firebaseio.com",
  });
  app = createApp(getFirestore());
});

// 2nd gen function. The former 1st gen "api" can't be converted in place, so
// this one has its own name and both can run side by side: deploy with
// `--only functions:apiV2` until "api" is no longer used, otherwise the
// Firebase CLI offers to delete it.
// `maxInstances` caps the bill if someone floods the API.
export const apiV2 = onRequest(
  { secrets: [serviceAccountKey], maxInstances: 5 },
  (req, res) => app(req, res)
);
