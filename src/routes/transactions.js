const { Router } = require("express");
const router = Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { authenticateToken } = require("../utils/authMiddleware");
const SIGNED_URL_SECRET = process.env.SIGNED_URL_SECRET || "thisc0deispr0grammedby@marloubonquin!";
const mysqlConnection = require("../database/database");

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    let subDir = "Transactions"; // Default directory
    if (req.route.path === "/" && req.method === "POST") {
      subDir = path.join(subDir, "file_sent"); // View file in the browser by filename
      router.get("/view/:filename", (req, res) => {
        const { filename } = req.params;

        // Fetch the file's path from the database based on the filename
        mysqlConnection.query(`SELECT filepath FROM qams_files WHERE filename = ? AND archived = FALSE;`, [filename], (error, rows) => {
          if (error) {
            console.log("SQL Error:", error);
            return res.status(500).json({ Status: "Error fetching file path" });
          }

          if (rows.length === 0) {
            return res.status(404).json({ Status: "File not found" });
          }

          const filePath = path.join(rows[0].filepath, filename); // Construct the full file path

          // Check if the file exists
          if (fs.existsSync(filePath)) {
            res.sendFile(filePath, (err) => {
              if (err) {
                console.log(err);
                res.status(500).json({ Status: "Error viewing file" });
              }
            });
          } else {
            res.status(404).json({ Status: "File not found on disk" });
          }
        });
      });
    } else if (req.route.path === "/update_progress/:transac_id" && req.method === "PUT") {
      subDir = path.join(subDir, "required_files");
    }

    const finalPath = path.join(__dirname, subDir);
    fs.mkdirSync(finalPath, { recursive: true }); // Ensure the directory exists
    cb(null, finalPath);
  },
  filename: (req, file, cb) => {
    cb(null, file.originalname);
  },
});

const fileFilter = (req, file, cb) => {
  const filetypes = /pdf|doc|docx/; // Allowed file types
  const mimetype = filetypes.test(file.mimetype);
  const extname = filetypes.test(path.extname(file.originalname).toLowerCase());

  console.log(`MIME type: ${file.mimetype}, Extension: ${path.extname(file.originalname)}`); // Log received types

  if (mimetype && extname) {
    return cb(null, true);
  }
  console.log(`File upload failed: ${file.originalname}, MIME type: ${file.mimetype}`);
  cb(new Error(`Error: File upload only supports the following file types - ${filetypes}`));
};

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB limit
  fileFilter,
});

// Middleware to serve static files
function generateSendSignedUrl(filename, expiresInSeconds = 300) {
  // 5 minutes
  const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const data = `${filename}:${expires}`;
  const signature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  // Use ? for the first query param, & for the rest
  return `view/${encodeURIComponent(filename)}?expires=${expires}&signature=${signature}`;
}

// Middleware to verify signed URL
function verifySendSignedUrl(filename, expires, signature) {
  const now = Math.floor(Date.now() / 1000);
  if (now > Number(expires)) return false;
  const data = `${filename}:${expires}`;
  const expectedSignature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  return signature === expectedSignature;
}

// Middleware to serve static files
function generateRequestSignedUrl(req_file, expiresInSeconds = 300) {
  // 5 minutes
  const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const data = `${req_file}:${expires}`;
  const signature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  // Use ? for the first query param, & for the rest
  return `req_view/${encodeURIComponent(req_file)}?expires=${expires}&signature=${signature}`;
}

// Middleware to verify signed URL
function verifyRequestSignedUrl(req_file, expires, signature) {
  const now = Math.floor(Date.now() / 1000);
  if (now > Number(expires)) return false;
  const data = `${req_file}:${expires}`;
  const expectedSignature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  return signature === expectedSignature;
}

// View file in the browser by filename (secured with signed URL)
router.get("/view/:filename", (req, res) => {
  const { filename } = req.params;
  const { expires, signature, generate } = req.query;

  // If ?generate=true is passed, return a signed URL
  if (generate === "true") {
    const signedUrl = generateSendSignedUrl(filename);
    return res.json({ signedUrl });
  }

  if (!expires || !signature || !verifySendSignedUrl(filename, expires, signature)) {
    return res.status(403).json({ Status: "Invalid or expired signed URL" });
  }

  const filePath = path.join(__dirname, "Transactions", "file_sent", filename);
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath, (err) => {
      if (err) {
        console.log(err);
        res.status(500).json({ Status: "Error viewing file" });
      }
    });
  } else {
    res.status(404).json({ Status: "File not found" });
  }
});

// View file in the browser by req_file (secured with signed URL)
router.get("/req_view/:req_file", (req, res) => {
  const { req_file } = req.params;
  const { expires, signature, generate } = req.query;

  if (generate === "true") {
    const signedUrl = generateRequestSignedUrl(req_file);
    return res.json({ signedUrl });
  }

  if (!expires || !signature || !verifyRequestSignedUrl(req_file, expires, signature)) {
    return res.status(403).json({ Status: "Invalid or expired signed URL" });
  }

  const filePath = path.join(__dirname, "Transactions", "required_files", req_file);
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath, (err) => {
      if (err) {
        console.log(err);
        res.status(500).json({ Status: "Error viewing file" });
      }
    });
  } else {
    res.status(404).json({ Status: "File not found" });
  }
});

router.use((req, res, next) => {
  // Allow the public file view routes
  if (req.method === "GET" && (req.path.startsWith("/view/") || req.path.startsWith("/req_view/"))) {
    return next();
  }
  authenticateToken(req, res, next);
});

// Add this middleware to prevent caching for all announcement routes
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Test route
router.get("/", (req, res) => {
  res.status(200).json("Server on 3000 and database is connected");
});

// Get all transactions
router.get("/all", (req, res) =>
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.account_name AS sender, 
            c.account_name AS recipient, 
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created,
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
        FROM 
            qams_transactions AS a 
        LEFT JOIN 
            qams_users AS b ON a.sender_id = b.user_id 
        LEFT JOIN 
            qams_users AS c ON a.recipient_id = c.user_id 
        WHERE 
            a.archived = FALSE;
        `,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching transactions" });
      }
    }
  )
);

// Get archived transactions
router.get("/archived", (req, res) =>
  mysqlConnection.query(
    `
    SELECT 
        a.*, 
        b.account_name AS sender, 
        c.account_name AS recipient, 
        DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created,
        DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
        DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
    FROM 
        qams_transactions AS a 
    LEFT JOIN 
        qams_users AS b ON a.sender_id = b.user_id 
    LEFT JOIN 
        qams_users AS c ON a.recipient_id = c.user_id 
    WHERE 
        a.archived = TRUE;
    `,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching archived transactions" });
      }
    }
  )
);

// Get pending transactions
router.get("/pending/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
    SELECT DISTINCT 
        a.*, 
        b.account_name AS sender, 
        c.account_name AS recipient, 
        DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created,
        DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
        DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
    FROM 
        qams_transactions AS a 
    LEFT JOIN 
        qams_users AS b ON a.sender_id = b.user_id 
    LEFT JOIN 
        qams_users AS c ON FIND_IN_SET(c.user_id, a.recipient_id)
    WHERE 
        a.recipient_id LIKE ? AND (a.deadline > NOW() OR a.deadline IS NULL) AND a.progress = 1 AND a.archived = FALSE;
    `,
    [user_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching pending transactions" });
      }
    }
  );
});

// Get incoming transactions
router.get("/incoming/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
    SELECT DISTINCT 
        a.*, 
        b.account_name AS sender, 
        c.account_name AS recipient, 
        DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
        DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
    FROM 
        qams_transactions AS a 
    LEFT JOIN 
        qams_users AS b ON a.sender_id = b.user_id 
    LEFT JOIN 
        qams_users AS c ON FIND_IN_SET(c.user_id, a.recipient_id)
    WHERE 
        a.recipient_id LIKE ? AND (a.deadline > NOW() OR a.deadline IS NULL) AND a.req_file IS NULL AND a.progress = 2 AND a.archived = FALSE;
    `,
    [user_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching incoming transactions" });
      }
    }
  );
});

// Get ongoing transactions
router.get("/ongoing/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
        SELECT DISTINCT 
            a.*, 
            b.account_name AS sender, 
            c.account_name AS recipient, 
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
        FROM 
            qams_transactions AS a 
        LEFT JOIN 
            qams_users AS b ON a.sender_id = b.user_id 
        LEFT JOIN 
            qams_users AS c ON a.recipient_id = c.user_id 
        WHERE 
            a.sender_id = ? AND (a.deadline > NOW() OR a.deadline IS NULL) AND a.progress IN (1, 2) AND a.archived = FALSE;
        `,
    [user_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching ongoing transactions" });
      }
    }
  );
});

// Get completed transactions
router.get("/completed/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
    SELECT DISTINCT 
        a.*, 
        b.account_name AS sender, 
        c.account_name AS recipient, 
        DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
        DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
    FROM 
        qams_transactions AS a 
    LEFT JOIN 
        qams_users AS b ON a.sender_id = b.user_id 
    LEFT JOIN 
        qams_users AS c ON FIND_IN_SET(c.user_id, a.recipient_id)
    WHERE 
        (a.sender_id = ? OR a.recipient_id LIKE ?) AND a.progress = 3 AND a.archived = FALSE;
    `,
    [user_id, user_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching archived transactions" });
      }
    }
  );
});

// Get overdue transactions
router.get("/overdue/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
        SELECT DISTINCT 
            a.*, 
            b.account_name AS sender, 
            c.account_name AS recipient, 
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
        FROM 
            qams_transactions AS a 
        LEFT JOIN 
            qams_users AS b ON a.sender_id = b.user_id 
        LEFT JOIN 
            qams_users AS c ON FIND_IN_SET(c.user_id, a.recipient_id)
        WHERE 
            (a.sender_id = ? OR a.recipient_id LIKE ?) AND a.progress IN (1, 2) AND a.deadline < NOW() AND a.archived = FALSE;
        `,
    [user_id, user_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching overdue transactions" });
      }
    }
  );
});

// Get disapproved transactions
router.get("/disapproved/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
        SELECT DISTINCT 
            a.*, 
            b.account_name AS sender, 
            c.account_name AS recipient, 
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
        FROM 
            qams_transactions AS a 
        LEFT JOIN 
            qams_users AS b ON a.sender_id = b.user_id 
        LEFT JOIN 
            qams_users AS c ON FIND_IN_SET(c.user_id, a.recipient_id)
        WHERE 
            (a.sender_id = ? OR a.recipient_id LIKE ?) AND a.progress = 0 AND a.archived = FALSE;
        `,
    [user_id, user_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching overdue transactions" });
      }
    }
  );
});

// Get pending count transactions
router.get("/pending_count/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
    SELECT 
        COUNT(*) AS count
    FROM 
        qams_transactions
    WHERE 
        recipient_id = ? AND (deadline > NOW() OR deadline IS NULL) AND progress = 1 AND archived = FALSE;
    `,
    [user_id],
    (error, rows) => {
      if (!error) {
        res.json({ count: rows[0].count });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching pending transactions" });
      }
    }
  );
});

// Get incoming count transactions
router.get("/incoming_count/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
    SELECT 
        COUNT(*) AS count 
    FROM 
        qams_transactions
    WHERE 
        recipient_id = ? AND (deadline > NOW() OR deadline IS NULL) AND req_file IS NULL AND progress = 2 AND archived = FALSE;
    `,
    [user_id],
    (error, rows) => {
      if (!error) {
        res.json({ count: rows[0].count });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching incoming transactions" });
      }
    }
  );
});

// Get ongoing count transactions
router.get("/ongoing_count/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
        SELECT 
            COUNT(*) AS count
        FROM 
            qams_transactions
        WHERE 
            sender_id = ? AND (deadline > NOW() OR deadline IS NULL) AND progress IN (1, 2) AND archived = FALSE;
        `,
    [user_id],
    (error, rows) => {
      if (!error) {
        res.json({ count: rows[0].count });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching ongoing transactions" });
      }
    }
  );
});

// Get completed count transactions
router.get("/completed_count/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
    SELECT 
        COUNT(*) AS count
    FROM 
        qams_transactions 
    WHERE 
        (sender_id = ? OR recipient_id = ?) AND progress = 4 AND archived = FALSE;
    `,
    [user_id, user_id],
    (error, rows) => {
      if (!error) {
        res.json({ count: rows[0].count });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching completed transactions" });
      }
    }
  );
});

router.get("/received/:recipient_id", (req, res) => {
  const { recipient_id } = req.params;
  mysqlConnection.query("SELECT COUNT(*) AS count FROM qams_transactions WHERE progress IN (1) AND recipient_id = ? AND archived = FALSE;", [recipient_id], (error, rows) => {
    if (!error) {
      res.json({ count: rows[0].count });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching transaction count" });
    }
  });
});

// Get transaction by ID
router.get("/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.account_name AS sender, 
            c.account_name AS recipient, 
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.deadline, '%Y-%m-%dT%H:%i:%s') AS deadline 
        FROM 
            qams_transactions AS a 
        LEFT JOIN 
            qams_users AS b ON a.sender_id = b.user_id 
        LEFT JOIN 
            qams_users AS c ON a.recipient_id = c.user_id 
        WHERE 
            a.archived = FALSE && transac_id = ?;
        `,
    [transac_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching transaction" });
      }
    }
  );
});

function deleteUploadedFile(path) {
  if (path) {
    fs.unlink(path, (err) => {
      if (err) console.error("Failed to delete uploaded file:", err);
      else console.log("Uploaded file deleted due to error.");
    });
  }
}

router.post("/", upload.single("file"), async (req, res) => {
  const { sender_id, recipient_id, subject, description, deadline, classification } = req.body;
  let filename = req.file ? req.file.originalname : null;
  let filepath = req.file ? req.file.path : null;

  console.log("Received Request with data:", req.body);
  console.log("File uploaded:", req.file);

  // Validate and parse recipient_id
  let recipientIds;
  try {
    recipientIds = JSON.parse(recipient_id);
    if (!Array.isArray(recipientIds) || recipientIds.length === 0) throw new Error();
  } catch {
    return res.status(400).json({ Status: "Invalid or empty recipient_id format" });
  }

  // Check for filename conflict across all users (not just sender)
  if (filename) {
    try {
      const [conflict] = await new Promise((resolve, reject) => {
        mysqlConnection.query("SELECT * FROM qams_transactions WHERE filename = ? AND archived = FALSE", [filename], (err, results) => {
          if (err) return reject(err);
          resolve(results);
        });
      });
      if (conflict) {
        // Do NOT delete the uploaded file, just block the transaction
        return res.status(409).json({ Status: "A transaction with this filename is already being sent by another user." });
      }
    } catch (err) {
      return res.status(500).json({ Status: "Error checking filename conflicts", error: err.message });
    }
  }

  async function getUniqueFilename(name, sender_id) {
    const ext = path.extname(name);
    const base = path.basename(name, ext);
    let uniqueName = name;
    let count = 1;

    while (true) {
      const [result] = await new Promise((resolve, reject) => {
        mysqlConnection.query("SELECT * FROM qams_transactions WHERE filename = ? AND sender_id = ?", [uniqueName, sender_id], (err, results) => {
          if (err) return reject(err);
          resolve(results);
        });
      });

      if (!result) break;

      uniqueName = `${base} (${count})${ext}`;
      count++;
    }
    return uniqueName;
  }

  if (filename) {
    try {
      filename = await getUniqueFilename(filename, sender_id); // pass sender_id here
      const newPath = path.join(path.dirname(filepath), filename);
      await fs.promises.rename(filepath, newPath);
      filepath = newPath;
    } catch (err) {
      console.error("Filename conflict resolution failed:", err);
      deleteUploadedFile(filepath);
      return res.status(500).json({ Status: "Error resolving filename conflicts", error: err.message });
    }
  }

  proceedWithInsert();

  function proceedWithInsert() {
    mysqlConnection.query("SELECT account_name FROM qams_users WHERE user_id = ?;", [sender_id], (error, senderResult) => {
      if (error) {
        deleteUploadedFile(filepath);
        return res.status(500).json({ Status: "Error fetching sender name", error: error.message });
      }
      if (senderResult.length === 0) return res.status(404).json({ Status: "Sender not found" });

      mysqlConnection.query("SELECT user_id, account_name FROM qams_users WHERE user_id IN (?);", [recipientIds], (error, recipientResults) => {
        if (error) {
          deleteUploadedFile(filepath);
          return res.status(500).json({ Status: "Error fetching recipients", error: error.message });
        }

        if (recipientResults.length === 0) return res.status(400).json({ Status: "No valid recipients found" });

        const values = recipientResults.map((r) => [sender_id, r.user_id, subject, description, deadline || null, classification, filename || null, filepath || null]);

        mysqlConnection.query("INSERT INTO qams_transactions (sender_id, recipient_id, subject, description, deadline, classification, filename, filepath) VALUES ?", [values], (error) => {
          if (error) {
            deleteUploadedFile(filepath);
            return res.status(500).json({ Status: "Error saving transactions", error: error.message });
          }

          req.app.get("io").emit("transactions_updated", { type: "created" });
          res.status(200).json({
            Status: "Transactions saved",
            insertedRows: values.length,
          });
        });
      });
    });
  }
});

// Move transaction to files
router.post("/move/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  const { college_name, program_name, level_name, area_name, subarea_name } = req.body;

  mysqlConnection.query("SELECT * FROM qams_transactions WHERE transac_id = ? AND archived = FALSE;", [transac_id], async (error, transactionRows) => {
    if (error) return res.status(500).json({ Status: "Error fetching transaction" });
    if (transactionRows.length === 0) return res.status(404).json({ Status: "Transaction not found" });

    const transaction = transactionRows[0];
    const originalFilePath = transaction.filepath;

    try {
      const dirPath = path.join(__dirname, "../data", college_name, program_name, level_name, area_name, "/");
      await fs.promises.mkdir(dirPath, { recursive: true });

      let baseName = path.basename(transaction.filename, path.extname(transaction.filename));
      let ext = path.extname(transaction.filename) || ".pdf";
      let finalFileName = `${baseName}${ext}`;
      let destinationPath = path.join(dirPath, finalFileName);
      let counter = 1;

      while (fs.existsSync(destinationPath)) {
        finalFileName = `${baseName} (${counter})${ext}`;
        destinationPath = path.join(dirPath, finalFileName);
        counter++;
      }

      mysqlConnection.query(
        "INSERT INTO qams_files (auth_id, filename, sub_area, subject, description, compliance, filepath, upload_at) VALUES (?, ?, ?, ?, ?, 3, ?, ?);",
        [transaction.sender_id, finalFileName, subarea_name, transaction.subject, transaction.description, dirPath, transaction.date_created],
        async (err) => {
          if (err) {
            console.error("Error saving file details:", err);
            return res.status(500).json({ Status: "Error saving file details" });
          }

          mysqlConnection.query("UPDATE qams_transactions SET progress = 3 WHERE transac_id = ?;", [transac_id], async (updateError) => {
            if (updateError) {
              console.error("Error updating transaction progress:", updateError);
              return res.status(500).json({ Status: "Error updating transaction progress" });
            }

            req.app.get("io").emit("transactions_updated", { type: "moved", transac_id });
            try {
              await fs.promises.copyFile(originalFilePath, destinationPath);
              return res.status(200).json({
                Status: "Transaction moved to files successfully and progress updated",
                filePath: destinationPath,
              });
            } catch (moveErr) {
              console.error("Error moving file:", moveErr);
              return res.status(500).json({ Status: "Error moving file to the specified directory" });
            }
          });
        }
      );
    } catch (err) {
      console.error("Unexpected error:", err);
      return res.status(500).json({ Status: "Unexpected error occurred" });
    }
  });
});

// Update transaction
router.put("/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  const { sender, sender_id, recipient, recipient_id, subject, description, date_created, deadline, classification, file_id, filename, filepath } = req.body;
  mysqlConnection.query(
    `SELECT (SELECT account_name FROM qams_users WHERE user_id = ?) AS sender_name,
                (SELECT account_name FROM qams_users WHERE user_id = ?) AS recipient_name;`,
    [sender_id, recipient_id],
    (error, result) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error fetching sender or recipient names" });
      }

      const { sender_name, recipient_name } = result[0];

      if (!sender_name || !recipient_name) {
        return res.status(404).json({ Status: "Sender or Recipient not found" });
      }

      mysqlConnection.query(
        "UPDATE qams_transactions SET sender = ?, sender_id = ?, recipient = ?, recipient_id = ?, subject = ?, description = ?, date_created = ?, deadline = ?, classification = ?, file_id = ?, filename = ?, filepath =?  WHERE transac_id = ?;",
        [sender, sender_id, recipient, recipient_id, subject, description, date_created, deadline, classification, file_id, filename, filepath, transac_id],
        (error) => {
          if (!error) {
            req.app.get("io").emit("transactions_updated", { type: "updated", transac_id });
            res.json({ Status: "transaction Updated" });
          } else {
            console.log(error);
            res.status(500).json({ Status: "Error updating transaction" });
          }
        }
      );
    }
  );
});

// Update transaction progress based on requirement
router.put("/update_progress/:transac_id", upload.single("file"), async (req, res) => {
  const { transac_id } = req.params;

  if (!req.file) {
    // No file uploaded, just update progress
    mysqlConnection.query("UPDATE qams_transactions SET progress = 3 WHERE transac_id = ?;", [transac_id], (updateError) => {
      if (updateError) {
        console.log(updateError);
        return res.status(500).json({ Status: "Error updating transaction progress" });
      }
      return res.json({ Status: "Transaction progress updated to 3 (completed) without file upload" });
    });
    return;
  }

  // Get transaction deadline first
  mysqlConnection.query("SELECT deadline FROM qams_transactions WHERE transac_id = ? AND progress = 2;", [transac_id], async (error, transactionRows) => {
    if (error) {
      console.log(error);
      deleteUploadedFile(req.file.path); // cleanup using existing function
      return res.status(500).json({ Status: "Error fetching transaction" });
    }

    if (transactionRows.length === 0) {
      deleteUploadedFile(req.file.path); // cleanup
      return res.status(404).json({ Status: "Transaction not found" });
    }

    const deadline = transactionRows[0].deadline;

    // Check deadline
    if (deadline && deadline !== "null") {
      const currentDate = new Date();
      const deadlineDate = new Date(deadline);

      if (currentDate > deadlineDate) {
        deleteUploadedFile(req.file.path); // cleanup
        return res.status(400).json({ Status: "Deadline has been reached, file upload is not allowed" });
      }
    }

    // File name handling - similar to the working POST route
    const uploadDir = path.dirname(req.file.path);
    const originalName = req.file.originalname;
    let base = path.parse(originalName).name;
    let ext = path.parse(originalName).ext;
    let proposedName = originalName;
    let counter = 1;
    let finalPath = path.join(uploadDir, proposedName);

    try {
      // Check for filename conflict in DB
      while (true) {
        const [existing] = await new Promise((resolve, reject) => {
          mysqlConnection.query("SELECT * FROM qams_transactions WHERE req_file = ? AND transac_id != ?;", [proposedName, transac_id], (err, results) => {
            if (err) return reject(err);
            resolve(results);
          });
        });

        // Check if file exists on filesystem
        const fileExists = fs.existsSync(finalPath);

        if (!existing && !fileExists) break;

        proposedName = `${base} (${counter})${ext}`;
        finalPath = path.join(uploadDir, proposedName);
        counter++;
      }

      // Move and rename file if needed
      if (proposedName !== req.file.originalname) {
        fs.renameSync(req.file.path, finalPath);
      }

      // Save filename in DB
      mysqlConnection.query("UPDATE qams_transactions SET req_file = ? WHERE transac_id = ?;", [proposedName, transac_id], (updateError) => {
        if (updateError) {
          console.log(updateError);
          deleteUploadedFile(finalPath); // rollback
          return res.status(500).json({ Status: "Error saving uploaded file" });
        }

        res.json({ Status: "File uploaded successfully", fileName: proposedName });
      });
    } catch (err) {
      console.error("File processing error:", err);
      deleteUploadedFile(req.file.path);
      return res.status(500).json({ Status: "Unexpected error", Error: err.message });
    }
  });
});

// Archive transaction
router.delete("/archive/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  mysqlConnection.query("UPDATE qams_transactions SET archived = TRUE WHERE transac_id = ?;", [transac_id], (error) => {
    if (!error) {
      req.app.get("io").emit("transactions_updated", { type: "archived", transac_id });
      res.json({ Status: "Transaction archived" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error archiving transaction" });
    }
  });
});

// Permanently delete transaction
router.delete("/delete/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  mysqlConnection.query("DELETE FROM qams_transactions WHERE transac_id = ?;", [transac_id], (error) => {
    if (!error) {
      req.app.get("io").emit("transactions_updated", { type: "deleted", transac_id });
      res.json({ Status: "Transaction permanently deleted" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error permanently deleting transaction" });
    }
  });
});

// receive transaction status
router.put("/received/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  mysqlConnection.query("UPDATE qams_transactions SET progress = 2 WHERE transac_id = ?;", [transac_id], (error) => {
    if (!error) {
      res.json({ Status: "Transaction received" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error recieving status" });
    }
  });
});

router.put("/disapprove/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  const { remarks } = req.body;

  if (!remarks) {
    return res.status(400).json({ Status: "Remarks are required" });
  }

  mysqlConnection.query("UPDATE qams_transactions SET progress = 0, remarks = ? WHERE transac_id = ?;", [remarks, transac_id], (error) => {
    if (!error) {
      res.json({ Status: "Transaction disapproved", Remarks: remarks });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error updating transaction status" });
    }
  });
});

// complete transaction status
router.put("/complete/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  mysqlConnection.query("UPDATE qams_transactions SET progress = 3 WHERE transac_id = ?;", [transac_id], (error) => {
    if (!error) {
      res.json({ Status: "Transaction complete" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error completing status" });
    }
  });
});

//Recover transaction
router.put("/recover/:transac_id", (req, res) => {
  const { transac_id } = req.params;
  mysqlConnection.query("UPDATE qams_transactions SET archived = FALSE WHERE transac_id = ?;", [transac_id], (error) => {
    if (!error) {
      req.app.get("io").emit("transactions_updated", { type: "recovered", transac_id });
      res.json({ Status: "Transaction Recovered" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error recovering transaction" });
    }
  });
});

module.exports = router;
