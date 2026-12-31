import express, { Express, Request, Response } from "express";
import * as admin from "firebase-admin";
import createTextRoutes from "./textRoutes";
import createUserRoutes from "./userRoutes";
import cors from "cors";

const createApp = (db: admin.firestore.Firestore): Express => {
  // Initialize Express app
  const app = express();
  const corsOptions = {
    origin: ["https://www.fastype.desem.dev", "https://fastype.desem.dev"],
    optionsSuccessStatus: 200,
  };

  app.use(cors(corsOptions));
  app.options("*", cors(corsOptions));

  // Middleware for parsing JSON
  app.use(express.json({ limit: "1mb" }));

  // Middleware for serving static files
  app.use(express.static("public"));

  // API root endpoint
  app.get("/", (req: Request, res: Response) => {
    res.send("Hello, welcome to my API!");
  });

  // Utilisation des routes et des middlewares
  app.use("/user", createUserRoutes(db));
  app.use("/texte", createTextRoutes(db));

  return app;
};

export default createApp;
