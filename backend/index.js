/**
 * @file Entry point of the backend API. Mounts the user, employee and chat
 * routers, then connects to MongoDB, seeds the employee collection and starts
 * the HTTP server.
 */

import "dotenv/config";
import express from "express";
import mongoose from "mongoose";
import cookieParser from "cookie-parser";
import router from "./routes/userRoute.js";
import employeeRouter from "./routes/employeeRoute.js";
import chatRouter from "./routes/chatRoute.js";
import seedEmployees from "./utils/seedEmployees.js";

const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/users", router);
app.use("/employees", employeeRouter);
app.use("/chat", chatRouter);

/**
 * Last-resort error handler. Always answers JSON and never sends a stack trace.
 * Catches malformed JSON bodies (from express.json) and any error a route did not handle.
 *
 * @param {Error & { status?: number, statusCode?: number, type?: string, expose?: boolean }} err
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error("Unhandled error", err);

  let message = "Something went wrong!";
  if (err.type === "entity.parse.failed") message = "Request body must be valid JSON!";
  else if (status < 500 && err.expose) message = err.message;

  res.status(status).json({ error: message });
});

// Start listening only once the database is reachable. A failed seed is
// logged but does not stop the server.
mongoose
  .connect(process.env.DB)
  .then(async () => {
    console.log("Connected to MongoDB");
    try {
      await seedEmployees();
    } catch (error) {
      console.error("Employee seeding failed", error);
    }
    app.listen(PORT, () => {
      console.log(`Server is running on http://localhost:${PORT}`);
    });
  })
  .catch((error) => {
    console.error("MongoDB connection failed", error);
  });