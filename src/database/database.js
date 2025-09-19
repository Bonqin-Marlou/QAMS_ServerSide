const mysql = require("mysql");

const dbConfig = {
  host: "localhost",
  port: 3306,
  user: "root",
  password: "",
  database: "qams_database",
  connectionLimit: 50,
  queueLimit: 100,
  waitForConnections: true,
};

let mysqlConnection;

function handleDisconnect() {
  mysqlConnection = mysql.createConnection(dbConfig);

  mysqlConnection.connect((error) => {
    if (error) {
      console.error("Database connection failed:", error);
      setTimeout(handleDisconnect, 5000); // Retry connection after 5 seconds
    } else {
      console.log("Database is connected");
    }
  });

  mysqlConnection.on("error", (error) => {
    console.error("Database error:", error);
    if (error.code === "PROTOCOL_CONNECTION_LOST" || error.code === "ECONNRESET") {
      console.log("Reconnecting to database...");
      handleDisconnect();
    } else {
      throw error;
    }
  });
}

handleDisconnect();

module.exports = mysqlConnection;
