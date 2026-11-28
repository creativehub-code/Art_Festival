const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoSanitize = require("express-mongo-sanitize");
const dotenv = require("dotenv");
const mongoose = require("mongoose");
const cookieParser = require("cookie-parser");
const jwt = require("jsonwebtoken");
const { setCsrfToken, validateCsrf } = require("./middleware/csrfMiddleware");
const { getValidatedFrontendUrl } = require("./utils/institutionTokenUtils");

const connectDB = require("./config/db");

dotenv.config();

// Fail fast at startup if FRONTEND_URL is missing or invalid in production
const validatedFrontendUrl = getValidatedFrontendUrl();

// Connect to Database
connectDB();

const app = express();
const PORT = process.env.PORT || 5000;


app.set('trust proxy', 1);
// Rate Limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.API_RATE_LIMIT ? parseInt(process.env.API_RATE_LIMIT) : 1000, // Limit each IP to 1000 requests per 15 minutes (higher for admin dashboard)
  message: "Too many requests from this IP, please try again after 15 minutes",
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiterIP = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 50, // Limit each IP to 50 attempts total per 15 minutes
  message: "Too many login/setup attempts from this IP, please try again after 15 minutes",
  standardHeaders: true,
  legacyHeaders: false,
  validate: { ip: false },
  keyGenerator: (req) => req.ip
});

const authLimiterAccount = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Limit each IP to 5 requests per specific account per 15 minutes
  message: "Too many login attempts for this account, please try again after 15 minutes",
  standardHeaders: true,
  legacyHeaders: false,
  validate: { ip: false },
  keyGenerator: (req) => {
    const identifier = req.body.email ? String(req.body.email).trim().toLowerCase() : "";
    return `${req.ip}-${identifier}`;
  }
});

const publicApplicationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.PUBLIC_APPLY_RATE_LIMIT ? parseInt(process.env.PUBLIC_APPLY_RATE_LIMIT, 10) : 10, // Maximum 10 requests per IP per 15 minutes
  message: { message: "Too many institution applications from this IP. Please try again after 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

const writeLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 120, // Limit to 120 write operations per minute per user/IP
  message: "Too many write operations, please try again after a minute",
  standardHeaders: true,
  legacyHeaders: false,
  validate: { ip: false },
  skip: (req) => req.method === "GET", // Apply only to POST, PUT, PATCH, DELETE
  keyGenerator: (req) => {
    try {
      let token;
      if (req.cookies && req.cookies.token) {
        token = req.cookies.token;
      } else if (req.headers.authorization && req.headers.authorization.startsWith("Bearer")) {
        token = req.headers.authorization.split(" ")[1];
      }
      if (token) {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded && decoded.id) {
          return decoded.id; // User-specific bucket
        }
      }
    } catch (e) {
      // Ignore token errors and fallback to IP
    }
    return req.ip;
  }
});

// Middleware
const allowedOrigins = [
  new URL(validatedFrontendUrl).origin,
  ...(process.env.NODE_ENV !== "production" ? ["http://localhost:3001"] : []),
].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        if (process.env.NODE_ENV === 'production') {
          return callback(new Error("Origin header required in production"));
        }
        return callback(null, true);
      }
      if (allowedOrigins.indexOf(origin) !== -1 || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
  }),
);

app.use(express.json({ limit: "5mb" }));

// Disable caching globally for API responses
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  next();
});
// Parse cookies before CSRF middleware
app.use(cookieParser());

// Anti-CSRF Token Generation Route
app.get("/api/csrf-token", setCsrfToken);

// Validate CSRF on all state-changing requests globally
app.use(validateCsrf);

// Security Middlewares
app.use(helmet());

// Express 5 compatible NoSQL sanitization
app.use((req, res, next) => {
  if (req.body) mongoSanitize.sanitize(req.body);
  if (req.query) mongoSanitize.sanitize(req.query);
  if (req.params) mongoSanitize.sanitize(req.params);
  next();
});


// Global API Rate Limiting
app.use("/api", apiLimiter);

// Specific Route Rate Limiting
app.use("/api/auth/login", authLimiterIP, authLimiterAccount);
app.use("/api/auth/setup", authLimiterIP, authLimiterAccount);
app.use("/api/participants", writeLimiter);
app.use("/api/programs", writeLimiter);
app.use("/api/languages", writeLimiter);
app.use("/api/marks", writeLimiter);
app.use("/api/stages", writeLimiter);
app.use("/api/chest-ranges", writeLimiter);
app.use("/api/institutions/apply", publicApplicationLimiter);
app.use("/api/institutions", writeLimiter);

// Routes
app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/institutions", require("./routes/institutionRoutes"));
app.use("/api/participants", require("./routes/participantRoutes"));
app.use("/api/teams", require("./routes/teamRoutes"));
app.use("/api/groups", require("./routes/groupRoutes"));
app.use("/api/chest-ranges", require("./routes/chestRangeRoutes"));
app.use("/api/languages", require("./routes/languageRoutes"));
app.use("/api/stages", require("./routes/stageRoutes"));
app.use("/api/programs", require("./routes/programRoutes"));
app.use("/api/marks", require("./routes/markRoutes"));
app.use("/api/judges", require("./routes/judgeRoutes"));
app.use("/api/judgeGroups", require("./routes/judgeGroupRoutes"));
app.use("/api/settings", require("./routes/settingsRoutes"));
app.use("/api/conversation-pairs", require("./routes/conversationPairRoutes"));
app.use("/api/rankings", require("./routes/rankingRoutes"));
app.use("/api/public", require("./routes/publicRoutes"));


// Basic Route
app.get("/", (req, res) => {
  res.send("Art Festival API is running");
});

// Global Error Handler (to avoid leaking internal error details)
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ 
    message: process.env.NODE_ENV === 'production' 
      ? "An internal server error occurred" 
      : err.message 
  });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
