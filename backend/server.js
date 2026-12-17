const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
require("dotenv").config();

// ──────────────────────────────────────────────
// Validate required environment variables on startup
// Logs clearly which vars are missing so Render logs
// make the problem obvious immediately.
// ──────────────────────────────────────────────
const REQUIRED_ENV = [
  "MONGODB_URI",
  "JWT_SECRET",
  "AWS_REGION",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_S3_BUCKET_NAME",
];

const missingVars = REQUIRED_ENV.filter((v) => !process.env[v]);
if (missingVars.length > 0) {
  console.error("❌ Missing required environment variables:");
  missingVars.forEach((v) => console.error(`   - ${v}`));
  console.error("   Add these in Render → your service → Environment tab.");
  process.exit(1); // fail fast — don't start a broken server
}

console.log("✅ Environment variables OK");
console.log(`   AWS region : ${process.env.AWS_REGION}`);
console.log(`   S3 bucket  : ${process.env.AWS_S3_BUCKET_NAME}`);
console.log(`   Key ID     : ${process.env.AWS_ACCESS_KEY_ID?.slice(0, 8)}...`);

// ──────────────────────────────────────────────
// Import routes
// ──────────────────────────────────────────────
const copyrightRoutes = require("./routes/copyright");
const contactRoutes = require("./routes/contactRoutes");
const patentRoutes = require("./routes/patents");
const consultationRoutes = require("./routes/consultations");
const otpRoutes = require("./routes/otpRoutes");
const fileRoutes = require("./routes/files");
const communicationRoutes = require("./routes/communications");
const exportRoutes = require("./routes/export");

const app = express();
const PORT = process.env.PORT || 3001;

// ──────────────────────────────────────────────
// Rate limiting
// ──────────────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  message: {
    success: false,
    error: "Too many requests, please try again later.",
  },
});

const consultationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,  // 20 submissions per hour per IP — reasonable for production
  message: {
    success: false,
    message: "Too many consultation submissions. Please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Skip rate limiting for admins checking their own submissions
  skip: (req) => req.method !== 'POST', // only limit POST (submissions), not GET
});

// ──────────────────────────────────────────────
// Middleware
// ──────────────────────────────────────────────
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

// Parse CORS origins from environment variable or use defaults
const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(origin => origin.trim())
  : [
      "http://localhost:3000",
      "http://localhost:5173",
      "http://127.0.0.1:3000",
      "http://127.0.0.1:5173",
    ];

// Add regex pattern for all Vercel preview deployments
const corsOrigins = [
  ...allowedOrigins,
  /\.vercel\.app$/, // Allows any *.vercel.app subdomain
];

app.use(
  cors({
    origin: corsOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-clerk-user-id", "x-is-admin"],
    credentials: true,
  })
);
app.use(globalLimiter);
app.use(morgan("combined"));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.set("trust proxy", 1);

// NOTE: Storage folder is intentionally NOT exposed via express.static.
// All file access goes through authenticated /api/files/* endpoints.

// ──────────────────────────────────────────────
// MongoDB connection
// ──────────────────────────────────────────────
mongoose
  .connect(
    process.env.MONGODB_URI || "mongodb://localhost:27017/ip_secure_legal"
  )
  .then(() => console.log("✅ Connected to MongoDB successfully"))
  .catch((error) => {
    console.error("❌ MongoDB connection error:", error);
    process.exit(1);
  });

// ──────────────────────────────────────────────
// Health check
// ──────────────────────────────────────────────
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "Server is running",
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || "development",
  });
});

app.get("/", (req, res) => {
  res.json({ message: "IPR Backend API is running 🔥" });
});

// ──────────────────────────────────────────────
// S3 connectivity debug — remove after confirming live upload works
// Hit GET /api/debug/s3 on the production URL to test credentials
// ──────────────────────────────────────────────
app.get("/api/debug/s3", async (req, res) => {
  try {
    const { S3Client, PutObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
    const s3 = new S3Client({
      region: process.env.AWS_REGION,
      credentials: {
        accessKeyId:     process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    });

    const testKey = `debug/connectivity-test-${Date.now()}.txt`;

    // Write a tiny test object
    await s3.send(new PutObjectCommand({
      Bucket:      process.env.AWS_S3_BUCKET_NAME,
      Key:         testKey,
      Body:        Buffer.from("connectivity-ok"),
      ContentType: "text/plain",
    }));

    // Clean it up immediately
    await s3.send(new DeleteObjectCommand({
      Bucket: process.env.AWS_S3_BUCKET_NAME,
      Key:    testKey,
    }));

    return res.json({
      success: true,
      message: "S3 connectivity OK — PutObject and DeleteObject both succeeded",
      region: process.env.AWS_REGION,
      bucket: process.env.AWS_S3_BUCKET_NAME,
      keyId:  process.env.AWS_ACCESS_KEY_ID?.slice(0, 8) + "...",
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: "S3 connectivity FAILED",
      error:   err.message,
      code:    err.Code || err.code,
      region:  process.env.AWS_REGION   || "NOT SET",
      bucket:  process.env.AWS_S3_BUCKET_NAME || "NOT SET",
      keyId:   process.env.AWS_ACCESS_KEY_ID
                 ? process.env.AWS_ACCESS_KEY_ID.slice(0, 8) + "..."
                 : "NOT SET",
    });
  }
});

// ──────────────────────────────────────────────
// API Routes
// ──────────────────────────────────────────────
app.use("/api", otpRoutes);
app.use("/api/copyright", copyrightRoutes);
app.use("/api/patents", patentRoutes);
app.use("/api/consultations", consultationLimiter, consultationRoutes);
app.use("/api/files", fileRoutes);
app.use("/api/communications", communicationRoutes);
app.use("/api/export", exportRoutes);
app.use("/api/contact",contactRoutes);

// ──────────────────────────────────────────────
// Multer error handler
// ──────────────────────────────────────────────
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    const messages = {
      LIMIT_FILE_SIZE: "File too large (max 20 MB)",
      LIMIT_FILE_COUNT: "Too many files (max 10)",
      LIMIT_UNEXPECTED_FILE: "Unexpected file field",
    };
    return res.status(400).json({
      success: false,
      message: messages[error.code] || "Upload error",
    });
  }
  next(error);
});

// ──────────────────────────────────────────────
// 404 handler
// ──────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Endpoint not found",
    path: req.originalUrl,
    availableEndpoints: [
      "/api/health",
      "/api/send-admin-otp",
      "/api/verify-admin-otp",
      "/api/copyright",
      "/api/contact",
      "/api/patents",
      "/api/consultations",
      "/api/files/download/:fileId",
      "/api/files/view/:fileId",
      
    ],
  });
});

// ──────────────────────────────────────────────
// Global error handler
// ──────────────────────────────────────────────
app.use((error, req, res, next) => {
  console.error("Global error handler:", error);
  res.status(500).json({ success: false, error: "Internal server error" });
});

// ──────────────────────────────────────────────
// Graceful shutdown
// ──────────────────────────────────────────────
const gracefulShutdown = (signal) => {
  return () => {
    console.log(`\n${signal} received. Shutting down...`);
    server.close(() => {
      mongoose.connection.close(false, () => {
        console.log("MongoDB disconnected.");
        process.exit(0);
      });
    });
    setTimeout(() => process.exit(1), 10000);
  };
};
process.on("SIGTERM", gracefulShutdown("SIGTERM"));
process.on("SIGINT", gracefulShutdown("SIGINT"));

const server = app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`☁️  File storage: AWS S3 (${process.env.AWS_S3_BUCKET_NAME})`);
  console.log(`📧 Email OTP active`);
});

module.exports = app;
