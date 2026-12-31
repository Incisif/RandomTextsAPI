import express, { Express, Request, Response } from "express";
import { Firestore } from "firebase-admin/firestore";
import createTextRoutes from "./textRoutes";
import createUserRoutes from "./userRoutes";
import cors from "cors";

const createApp = (db: Firestore): Express => {
  // Initialize Express app
  const app = express();
  app.disable("x-powered-by");
  // Google's front end appends the caller's address to X-Forwarded-For: only
  // that last entry can be trusted, callers can write the others.
  app.set("trust proxy", 1);
  const corsOptions = {
    origin: ["https://www.fastype.desem.dev", "https://fastype.desem.dev"],
    optionsSuccessStatus: 200,
  };

  app.use(cors(corsOptions));
  app.options("*", cors(corsOptions));

  // Middleware for parsing JSON
  app.use(express.json({ limit: "1mb" }));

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
