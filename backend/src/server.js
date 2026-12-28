const dns = require("node:dns");
dns.setServers(["8.8.8.8", "1.1.1.1"]);

require("dotenv").config({
  path: require("node:path").join(__dirname, "..", ".env")
});

const cors = require("cors");
const express = require("express");
const http = require("http");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { initSocket } = require("./socket");
const { logPasswordResetMailerStatus } = require("./services/passwordResetMailer");

const app = express();
const httpServer = http.createServer(app);

// Allowed frontend origins
const clientOrigins = [
  "http://localhost:5173",
  "http://localhost:5174"
];

// CORS configuration
app.use(cors({
  origin: clientOrigins,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  credentials: true
}));

// Middleware
app.use(express.json());

// Health check routes
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

// Authentication and API routes
app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/users", require("./routes/userRoutes"));
app.use("/api/messages", require("./routes/messageRoutes"));
app.use("/api/chats", require("./routes/chatRoutes"));
app.use("/api/calls", require("./routes/callRoutes"));

// Development token route
app.post("/api/dev-token", (req, res) => {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.DEV_AUTH_ENABLED !== "true"
  ) {
    return res.status(404).json({ error: "Not found" });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(500).json({
      error: "JWT_SECRET is not configured."
    });
  }

  const body = req.body || {};

  const userId =
    typeof body.userId === "string" ? body.userId.trim() : "";

  const name =
    typeof body.name === "string" ? body.name.trim() : "";

  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(userId)) {
    return res.status(400).json({
      error: "A valid userId is required."
    });
  }

  const user = {
    id: userId,
    name: name || userId
  };

  const token = jwt.sign(
    { name: user.name },
    process.env.JWT_SECRET,
    {
      subject: userId,
      expiresIn: "1h"
    }
  );

  return res.json({ token, user });
});

// Initialize Socket.IO
initSocket(httpServer);

// Start backend server
async function startServer() {
  try {
    const mongoUri =
      process.env.MONGODB_URI || process.env.MONGO_URI;

    if (mongoUri) {
      await mongoose.connect(mongoUri);
      console.log("MongoDB connected successfully.");
    } else {
      console.warn(
        "MONGODB_URI is not set; message and call history require a MongoDB connection."
      );
    }

    const port = Number(process.env.PORT) || 4000;
    logPasswordResetMailerStatus();

    httpServer.listen(port, () => {
      console.log(`Backend listening on port ${port}`);
      console.log("Allowed frontend origins:", clientOrigins);
    });

  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = { app, httpServer, startServer };