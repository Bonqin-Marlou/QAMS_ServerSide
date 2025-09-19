const jwt = require("jsonwebtoken");
const mysqlConnection = require("../database/database");
const SECRET_KEY = "thisc0deispr0grammedby@marloubonquin!";

// In-memory blacklist (use Redis or DB for production)
const tokenBlacklist = new Set();

// Generate token
function generateToken(user) {
  return jwt.sign({ id: user.id, role: user.role }, SECRET_KEY, {
    expiresIn: "8h",
  });
}

// Middleware to verify token
function authenticateToken(req, res, next) {
  const authHeader = req.headers["authorization"];
  const token = authHeader && authHeader.split(" ")[1]; // Format: Bearer TOKEN

  if (!token) return res.status(401).json({ message: "Missing token" });

  // Check blacklist
  if (tokenBlacklist.has(token)) {
    return res.status(403).json({ message: "Token has been logged out" });
  }

  jwt.verify(token, SECRET_KEY, (err, user) => {
    if (err) return res.status(403).json({ message: "Invalid token" });
    req.user = user;
    next();
  });
}

// Add this function for logout
function blacklistToken(token) {
  tokenBlacklist.add(token);
}

module.exports = {
  generateToken,
  authenticateToken,
  blacklistToken,
};
