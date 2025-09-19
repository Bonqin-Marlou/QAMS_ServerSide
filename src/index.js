const express = require("express");
const cors = require("cors");
const { authenticateToken } = require("./utils/authMiddleware");
const http = require("http");
const socketIo = require("socket.io");
const app = express();

// Settings
app.set("port", process.env.PORT || 3000);

// Middlewares
app.use(express.json());
app.use(cors());

// Create HTTP server and Socket.IO instance
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

// Make io available to routes
app.set("io", io);

// Routes
app.use("/announcements", authenticateToken, require("./routes/announcements"));
app.use("/pathcollareas", authenticateToken, require("./routes/pathcollareas"));
app.use("/pathcolleges", authenticateToken, require("./routes/pathcolleges"));
app.use("/pathareas", authenticateToken, require("./routes/pathareas"));
app.use("/colleges", authenticateToken, require("./routes/colleges"));
app.use("/offices", authenticateToken, require("./routes/offices"));
app.use("/areas", authenticateToken, require("./routes/areas"));
app.use("/paths", authenticateToken, require("./routes/paths"));

// Users route: only protect non-auth routes inside users.js
app.use("/transactions", require("./routes/transactions"));
app.use("/programs", require("./routes/programs"));
app.use("/users", require("./routes/users"));
app.use("/files", require("./routes/files"));

// Socket.IO connection event
io.on("connection", (socket) => {
  console.log("A client connected: " + socket.id);
  socket.on("disconnect", () => {
    console.log("Client disconnected: " + socket.id);
  });
});

// Starting the Server
server.listen(app.get("port"), () => {
  console.log("Server on port", app.get("port"));
});

//pm2 kill
//pm2 start pm2.config.js
//pm2 flush
//pm2 logs --raw
