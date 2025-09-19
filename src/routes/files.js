const { Router } = require("express");
const router = Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs-extra");
const crypto = require("crypto");
const { authenticateToken } = require("../utils/authMiddleware");
const SIGNED_URL_SECRET = process.env.SIGNED_URL_SECRET || "thisc0deispr0grammedby@marloubonquin!";
const mysqlConnection = require("../database/database");

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, "../data"));
  },
  filename: (req, file, cb) => {
    cb(null, file.originalname);
  },
});

const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

function deleteUploadedFile(path) {
  if (path) {
    fs.unlink(path, (err) => {
      if (err) console.error("Failed to delete uploaded file:", err);
      else console.log("Uploaded file deleted due to error.");
    });
  }
}

function cleanupUploadedFiles(files) {
  if (files && Array.isArray(files)) {
    files.forEach((file) => {
      if (file.path) {
        fs.unlink(file.path)
          .then(() => console.log(`Deleted temp file: ${file.path}`))
          .catch((err) => console.error(`Failed to delete temp file ${file.path}:`, err));
      }
    });
  }
}

// Middleware to serve static files
function generateFileSignedUrl(filename, expiresInSeconds = 300) {
  // 5 minutes
  const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const data = `${filename}:${expires}`;
  const signature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  // Use ? for the first query param, & for the rest
  return `view/${encodeURIComponent(filename)}?expires=${expires}&signature=${signature}`;
}

// Middleware to verify signed URL
function verifyFileSignedUrl(filename, expires, signature) {
  const now = Math.floor(Date.now() / 1000);
  if (now > Number(expires)) return false;
  const data = `${filename}:${expires}`;
  const expectedSignature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  return signature === expectedSignature;
}

// Middleware to serve static files
function generateToolSignedUrl(filename, expiresInSeconds = 300) {
  // 5 minutes
  const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const data = `${filename}:${expires}`;
  const signature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  // Use ? for the first query param, & for the rest
  return `tool/${encodeURIComponent(filename)}?expires=${expires}&signature=${signature}`;
}

// Middleware to verify signed URL
function verifyToolSignedUrl(filename, expires, signature) {
  const now = Math.floor(Date.now() / 1000);
  if (now > Number(expires)) return false;
  const data = `${filename}:${expires}`;
  const expectedSignature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  return signature === expectedSignature;
}

// View file in the browser by filename (secured with signed URL)
router.get("/view/:filename", (req, res) => {
  const { filename } = req.params;
  const { expires, signature, generate } = req.query;

  // If ?generate=true is passed, return a signed URL
  if (generate === "true") {
    const signedUrl = generateFileSignedUrl(filename);
    return res.json({ signedUrl });
  }

  if (!expires || !signature || !verifyFileSignedUrl(filename, expires, signature)) {
    return res.status(403).json({ Status: "Invalid or expired signed URL" });
  }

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

// View file in the browser by req_file (secured with signed URL)
router.get("/tool/:filename", (req, res) => {
  const { filename } = req.params;
  const { expires, signature, generate } = req.query;

  if (generate === "true") {
    const signedUrl = generateToolSignedUrl(filename);
    return res.json({ signedUrl });
  }

  if (!expires || !signature || !verifyToolSignedUrl(filename, expires, signature)) {
    return res.status(403).json({ Status: "Invalid or expired signed URL" });
  }

  const filePath = path.join(__dirname, "../tools", filename);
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
  if (req.method === "GET" && (req.path.startsWith("/view/") || req.path.startsWith("/tool/"))) {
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

// Get all files
router.get("/all", (req, res) => {
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.account_name AS author,
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created,
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.upload_at, '%Y-%m-%dT%H:%i:%s') AS upload_at
        FROM 
            qams_files AS a 
        LEFT JOIN 
            qams_users AS b ON a.auth_id = b.user_id
        WHERE 
            a.archived = FALSE;
    `,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching files" });
      }
    }
  );
});

router.get("/empty", (req, res) => {
  mysqlConnection.query(`SELECT * FROM qams_files WHERE file_id = 0`, (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching files" });
    }
  });
});

//Get Rececent Uploads Count for Admin and Super Admin
router.get("/recent_uploads/:user_id", (req, res) => {
  const { user_id } = req.params;

  mysqlConnection.query(
    `
    SELECT DISTINCT
        f.*, 
        u.account_name AS author,
        DATE_FORMAT(fc.changed_at, '%Y-%m-%dT%H:%i:%s') AS changed_at,
        fc.id AS fc_id,
        fc.filename AS file,
        fc.action AS file_action,
        SUBSTRING_INDEX(fc.filepath, '\\\\', -5) AS short_path,
        SUBSTRING_INDEX(f.filepath, '\\\\', -5) AS short_filepath
    FROM 
        qams_file_changes AS fc
    JOIN 
        qams_files AS f ON fc.file_id = f.file_id
    LEFT JOIN 
        qams_users AS u ON f.auth_id = u.user_id
    LEFT JOIN 
        qams_programs AS p ON f.filepath LIKE CONCAT('%', p.abbreviation, '%')
    LEFT JOIN 
        qams_levels AS l ON f.filepath LIKE CONCAT('%', l.level, '%')
    LEFT JOIN 
        qams_seen_recent_uploads AS sru ON fc.id = sru.file_changed_id AND sru.user_id = ?
    WHERE 
        f.archived = FALSE
        AND sru.file_changed_id IS NULL
        AND (
            (p.status = 2 AND l.level = 'Level 1') OR
            (p.status = 3 AND l.level = 'Level 2') OR
            (p.status = 4 AND l.level = 'Level 3') OR
            (p.status = 5 AND l.level = 'Level 4')
        )
    ORDER BY fc.changed_at ASC;
    `,
    [user_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.error("Database Error:", error);
        res.status(500).json({ Status: "Error fetching recent uploads", Error: error });
      }
    }
  );
});

//Get Rececent Uploads Count for Admin and Super Admin
router.get("/recent_uploads_count/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query(
    `
    SELECT COUNT(DISTINCT fc.file_id, fc.filename, fc.filepath, fc.changed_at) AS count
    FROM 
        qams_file_changes AS fc
    JOIN 
        qams_files AS f ON fc.file_id = f.file_id
    LEFT JOIN 
        qams_programs AS p ON f.filepath LIKE CONCAT('%', p.abbreviation, '%')
    LEFT JOIN 
        qams_levels AS l ON f.filepath LIKE CONCAT('%', l.level, '%')
    LEFT JOIN 
        qams_seen_recent_uploads AS sru ON fc.id = sru.file_changed_id AND sru.user_id = ?
    WHERE 
        f.archived = FALSE
        AND sru.file_changed_id IS NULL
        AND (
            (p.status = 2 AND l.level = 'Level 1') OR
            (p.status = 3 AND l.level = 'Level 2') OR
            (p.status = 4 AND l.level = 'Level 3') OR
            (p.status = 5 AND l.level = 'Level 4')
        );
    `,
    [user_id],
    (error, rows) => {
      if (!error) {
        res.json({ count: rows[0].count });
      } else {
        console.error("Database Error:", error);
        res.status(500).json({ Status: "Error fetching recent uploads count", Error: error });
      }
    }
  );
});

//Get Rececent Uploads for Area Chairperson and Dean
router.get("/recent_uploads_ACAD/:designation/:user_id", (req, res) => {
  const { designation, user_id } = req.params;

  mysqlConnection.query(
    `
    SELECT DISTINCT
        f.*,
        u.account_name AS author,
        DATE_FORMAT(fc.changed_at, '%Y-%m-%dT%H:%i:%s') AS changed_at,
        fc.id AS fc_id,
        fc.filename AS file,
        fc.action AS file_action,
        SUBSTRING_INDEX(fc.filepath, '\\\\', -5) AS short_path,
        SUBSTRING_INDEX(f.filepath, '\\\\', -5) AS short_filepath
    FROM 
        qams_file_changes AS fc
    JOIN 
        qams_files AS f ON fc.file_id = f.file_id
    LEFT JOIN 
        qams_users AS u ON f.auth_id = u.user_id
    LEFT JOIN 
        qams_college AS c ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
    LEFT JOIN 
        qams_programs AS p ON f.filepath LIKE CONCAT('%', p.abbreviation, '%')
    LEFT JOIN 
        qams_levels AS l ON f.filepath LIKE CONCAT('%', l.level, '%')
    LEFT JOIN 
        qams_areas AS a ON f.filepath LIKE CONCAT('%', a.area, '%')
    LEFT JOIN 
        qams_seen_recent_uploads AS sru ON fc.id = sru.file_changed_id AND sru.user_id = ?
    WHERE 
        f.archived = FALSE
        AND sru.file_changed_id IS NULL
        AND (
            (p.status = 2 AND l.level = 'Level 1') OR
            (p.status = 3 AND l.level = 'Level 2') OR
            (p.status = 4 AND l.level = 'Level 3') OR
            (p.status = 5 AND l.level = 'Level 4')
        )
        AND (c.abbreviation = ? OR a.area = ?)
    ORDER BY fc.changed_at ASC;
    `,
    [user_id, designation, designation],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.error("Database Error:", error);
        res.status(500).json({ Status: "Error fetching recent uploads", Error: error });
      }
    }
  );
});

//Get Rececent Uploads Count for Area Chairperson and Dean
router.get("/recent_uploads_count_ACAD/:designation/:user_id", (req, res) => {
  const { designation, user_id } = req.params;

  mysqlConnection.query(
    `
    SELECT COUNT(DISTINCT fc.file_id, fc.filename, fc.filepath, fc.changed_at) AS count
    FROM 
        qams_file_changes AS fc
    JOIN 
        qams_files AS f ON fc.file_id = f.file_id
    LEFT JOIN 
        qams_college AS c ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
    LEFT JOIN 
        qams_programs AS p ON f.filepath LIKE CONCAT('%', p.abbreviation, '%')
    LEFT JOIN 
        qams_levels AS l ON f.filepath LIKE CONCAT('%', l.level, '%')
    LEFT JOIN 
        qams_areas AS a ON f.filepath LIKE CONCAT('%', a.area, '%')
    LEFT JOIN 
        qams_seen_recent_uploads AS sru ON fc.id = sru.file_changed_id AND sru.user_id = ?
    WHERE 
        f.archived = FALSE
        AND sru.file_changed_id IS NULL
        AND (
            (p.status = 2 AND l.level = 'Level 1') OR
            (p.status = 3 AND l.level = 'Level 2') OR
            (p.status = 4 AND l.level = 'Level 3') OR
            (p.status = 5 AND l.level = 'Level 4')
        )
        AND (c.abbreviation = ? OR a.area = ?);
    `,
    [user_id, designation, designation],
    (error, rows) => {
      if (!error) {
        res.json({ count: rows[0].count });
      } else {
        console.error("Database Error:", error);
        res.status(500).json({ Status: "Error fetching recent uploads count", Error: error });
      }
    }
  );
});

router.get("/compliance_changes/:designation/:user_id", (req, res) => {
  const { designation, user_id } = req.params;

  // Split the designation by comma into college abbreviation and area
  const [collegeAbbreviation, area] = designation.split(",");

  mysqlConnection.query(
    `
    SELECT DISTINCT
        cc.*,
        f.filename,
        DATE_FORMAT(cc.changed_at, '%Y-%m-%dT%H:%i:%s') AS changed_at
    FROM 
        qams_compliance_changes AS cc
    JOIN 
        qams_files AS f ON cc.file_id = f.file_id
    LEFT JOIN 
        qams_college AS c ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
    LEFT JOIN 
        qams_areas AS a ON f.filepath LIKE CONCAT('%', a.area, '%')
    LEFT JOIN 
        qams_seen_compliance_changes AS scc ON cc.id = scc.compliance_changed_id AND scc.user_id = ?
    WHERE 
        f.archived = FALSE
        AND scc.compliance_changed_id IS NULL
        AND c.abbreviation = ? 
        AND a.area = ?
    ORDER BY 
        cc.changed_at DESC;
    `,
    [user_id, collegeAbbreviation, area],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.error("Database Error:", error);
        res.status(500).json({ Status: "Error fetching compliance changes", Error: error });
      }
    }
  );
});

router.get("/compliance_changes_count/:designation/:user_id", (req, res) => {
  const { designation, user_id } = req.params;

  // Split the designation by comma into college abbreviation and area
  const [collegeAbbreviation, area] = designation.split(",");

  mysqlConnection.query(
    `
    SELECT COUNT(DISTINCT cc.id, cc.changed_at) AS count
    FROM 
        qams_compliance_changes AS cc
    JOIN 
        qams_files AS f ON cc.file_id = f.file_id
    LEFT JOIN 
        qams_college AS c ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
    LEFT JOIN 
        qams_areas AS a ON f.filepath LIKE CONCAT('%', a.area, '%')
    LEFT JOIN 
        qams_seen_compliance_changes AS scc ON cc.id = scc.compliance_changed_id AND scc.user_id = ?
    WHERE 
        f.archived = FALSE
        AND scc.compliance_changed_id IS NULL
        AND c.abbreviation = ? 
        AND a.area = ?
    ORDER BY 
        cc.changed_at DESC;
    `,
    [user_id, collegeAbbreviation, area],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.error("Database Error:", error);
        res.status(500).json({ Status: "Error fetching compliance changes", Error: error });
      }
    }
  );
});

// Combined route for files
router.get("/all/:college_name/:program_name/:level_name/:area_name", (req, res) => {
  const { college_name, program_name, level_name, area_name } = req.params;

  // Construct the folder path based on the hierarchy
  const folderPath = path.join(__dirname, "../data", college_name, program_name, level_name, area_name) + "\\";

  // Fetch database metadata for
  mysqlConnection.query(
    `
        SELECT DISTINCT
            a.*, 
            b.account_name AS author,
            IFNULL(fc_latest.id, 0) AS fc_id,
            IFNULL(fc_latest.filename, '') AS file,
            IFNULL(fc_latest.action, '') AS file_action,
            IFNULL(SUBSTRING_INDEX(fc_latest.filepath, '\\\\', -5), '') AS short_path,
            SUBSTRING_INDEX(a.filepath, '\\\\', -5) AS short_filepath,
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created,
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.upload_at, '%Y-%m-%dT%H:%i:%s') AS upload_at,
            IFNULL(DATE_FORMAT(fc_latest.changed_at, '%Y-%m-%dT%H:%i:%s'), '0000-00-00T00:00:00') AS changed_at
        FROM 
            qams_files AS a 
        LEFT JOIN (
            SELECT fc1.*
            FROM qams_file_changes fc1
            INNER JOIN (
                SELECT file_id, MAX(changed_at) AS max_changed
                FROM qams_file_changes
                GROUP BY file_id
            ) fc2 ON fc1.file_id = fc2.file_id AND fc1.changed_at = fc2.max_changed
        ) AS fc_latest ON a.file_id = fc_latest.file_id
        LEFT JOIN 
            qams_users AS b ON a.auth_id = b.user_id
        WHERE 
            a.archived = FALSE
            AND a.filepath = ?;
    `,
    [folderPath],
    (error, rows) => {
      if (error) {
        console.log("SQL Error:", error);
        return res.status(500).json({ Status: "Error fetching files" });
      }

      if (rows.length === 0) {
        return res.status(404).json({ Status: "No accreditations found" });
      }

      console.log("Rows retrieved for accreditations:", rows); // Debugging log
      res.json({
        Status: "Accreditations retrieved successfully",
        metadata: rows,
      });
    }
  );
});

// Combined route for acrhived files
router.get("/archived/:college_name/:program_name/:level_name/:area_name", (req, res) => {
  const { college_name, program_name, level_name, area_name } = req.params;

  // Construct the folder path based on the hierarchy
  const folderPath = path.join(_dirname, "../data", college_name, program_name, level_name, area_name) + "\\"; // Add trailing backslash

  // Fetch database metadata for
  mysqlConnection.query(
    `
        SELECT DISTINCT
            a.*, 
            b.account_name AS author,
            IFNULL(fc_latest.id, 0) AS fc_id,
            IFNULL(fc_latest.filename, '') AS file,
            IFNULL(fc_latest.action, '') AS file_action,
            IFNULL(SUBSTRING_INDEX(fc_latest.filepath, '\\\\', -5), '') AS short_path,
            SUBSTRING_INDEX(a.filepath, '\\\\', -5) AS short_filepath,
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created,
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.upload_at, '%Y-%m-%dT%H:%i:%s') AS upload_at,
            IFNULL(DATE_FORMAT(fc_latest.changed_at, '%Y-%m-%dT%H:%i:%s'), '0000-00-00T00:00:00') AS changed_at
        FROM 
            qams_files AS a 
        LEFT JOIN (
            SELECT fc1.*
            FROM qams_file_changes fc1
            INNER JOIN (
                SELECT file_id, MAX(changed_at) AS max_changed
                FROM qams_file_changes
                GROUP BY file_id
            ) fc2 ON fc1.file_id = fc2.file_id AND fc1.changed_at = fc2.max_changed
        ) AS fc_latest ON a.file_id = fc_latest.file_id
        LEFT JOIN 
            qams_users AS b ON a.auth_id = b.user_id
        WHERE 
            a.archived = TRUE
            AND a.filepath = ?;
    `,
    [folderPath],
    (error, rows) => {
      if (error) {
        console.log("SQL Error:", error);
        return res.status(500).json({ Status: "Error fetching files" });
      }

      if (rows.length === 0) {
        return res.status(404).json({ Status: "No accreditations found" });
      }

      console.log("Rows retrieved for accreditations:", rows); // Debugging log
      res.json({
        Status: "Accreditations retrieved successfully",
        metadata: rows,
      });
    }
  );
});

// Get archived files
router.get("/archived", (req, res) => {
  mysqlConnection.query("SELECT * FROM qams_files WHERE archived = TRUE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching archived files" });
    }
  });
});

// Get total file count
router.get("/total", (req, res) => {
  mysqlConnection.query("SELECT COUNT(*) AS count FROM qams_files WHERE archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json({ count: rows[0].count });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching total files" });
    }
  });
});

router.get("/tool", (req, res) => {
  fs.readdir(path.join(__dirname, "../tools"), (err, files) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ Status: "Error reading directory" });
    }

    // Filter for .pdf files
    const pdfFiles = files.filter((file) => file.endsWith(".pdf"));

    // Get file stats and sort by modified time
    const fileDetails = pdfFiles.map((file) => {
      const filePath = path.join(__dirname, "../tools", file);
      const stats = fs.statSync(filePath); // Synchronous for simplicity
      return { file, mtime: stats.mtime };
    });

    // Sort files by modified time (newest first)
    fileDetails.sort((a, b) => b.mtime - a.mtime);

    // Extract sorted file names
    const sortedFiles = fileDetails.map((details) => details.file);

    res.json({ files: sortedFiles });
  });
});

// Get file by ID
router.get("/:file_id", (req, res) => {
  const { file_id } = req.params;
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.account_name AS author,
            IFNULL(fc.id, 0) AS fc_id,
            IFNULL(fc.filename, '') AS file,
            IFNULL(fc.action, '') AS file_action,
            IFNULL(SUBSTRING_INDEX(fc.filepath, '\\\\', -5), '') AS short_path,
            SUBSTRING_INDEX(a.filepath, '\\\\', -5) AS short_filepath,
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created,
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.upload_at, '%Y-%m-%dT%H:%i:%s') AS upload_at,
            IFNULL(DATE_FORMAT(fc.changed_at, '%Y-%m-%dT%H:%i:%s'), '0000-00-00T00:00:00') AS changed_at
        FROM 
            qams_files AS a 
        LEFT JOIN 
            qams_file_changes AS fc ON a.file_id = fc.file_id
        LEFT JOIN 
            qams_users AS b ON a.auth_id = b.user_id
        WHERE 
            a.file_id = ?;
    `,
    [file_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching file" });
      }
    }
  );
});

router.get("/all-subareas/:area_name", (req, res) => {
  const { area_name } = req.params;

  // Get all possible sub-areas for the specified area
  const allSubAreas = getAvailableSubAreas(area_name);

  // Return the full list without filtering
  res.json({ subAreas: allSubAreas });
});

router.get("/subareas/:college_name/:program_name/:level_name/:area_name", (req, res) => {
  const { college_name, program_name, level_name, area_name } = req.params;

  const filepathPattern = `%${college_name}%${program_name}%${level_name}%${area_name}%`;

  mysqlConnection.query(`SELECT DISTINCT sub_area FROM qams_files WHERE filepath LIKE ? AND archived = FALSE`, [filepathPattern], (error, existingSubAreas) => {
    if (error) {
      console.error("Database Error:", error);
      return res.status(500).json({ Status: "Error fetching sub-areas", Error: error });
    }

    const availableSubAreas = getAvailableSubAreas(area_name);

    // Instead of filtering what is missing, we only keep what exists
    const existingSubAreaNames = existingSubAreas.map((sub) => sub.sub_area); // ["A", "B", "C", ...]
    const validSubAreas = availableSubAreas.filter((subArea) => existingSubAreaNames.includes(subArea));

    res.json({ subAreas: validSubAreas });
  });
});

//The getAvailableSubAreas function remains unchanged.
function getAvailableSubAreas(area_name) {
  const areaRanges = {
    "Area I": "A-H",
    "Area II": "A-I",
    "Area III": "A-H",
    "Area IV": "A-H",
    "Area V": "A-G",
    "Area VI": "A",
    "Area VII": "A-G",
    "Area VIII": "A-F",
    "Area IX": "A-G",
    "Area X": "A-J",
  };

  const range = areaRanges[area_name];
  if (range) {
    const [start, end] = range.split("-");
    const subAreas = [];
    for (let i = start.charCodeAt(0); i <= end.charCodeAt(0); i++) {
      subAreas.push(String.fromCharCode(i));
    }
    return subAreas;
  }
  return [];
}

router.get("/compliance/:program_id/:area_name", (req, res) => {
  const { program_id, area_name } = req.params;

  // Define expected sub-areas per area
  const expectedSubAreas = {
    "Area I": 8,
    "Area II": 9,
    "Area III": 8,
    "Area IV": 8,
    "Area V": 7,
    "Area VI": 1,
    "Area VII": 7,
    "Area VIII": 6,
    "Area IX": 7,
    "Area X": 10,
  };

  const expectedTotal = expectedSubAreas[area_name] || 0;

  mysqlConnection.query(
    `
      SELECT 
        f.sub_area,
        AVG(f.compliance) AS avg_compliance
      FROM 
        qams_files AS f
      LEFT JOIN 
        qams_programs AS p ON p.program_id = ?
      LEFT JOIN
        qams_levels AS l ON p.program_id = l.prog_id
      LEFT JOIN
        qams_college AS c ON p.coll_id = c.college_id
      WHERE 
        f.archived = FALSE
        AND (
          (p.status = 2 AND l.level = 'Level 1') OR
          (p.status = 3 AND l.level = 'Level 2') OR
          (p.status = 4 AND l.level = 'Level 3') OR
          (p.status = 5 AND l.level = 'Level 4')
        )
        AND f.filepath LIKE CONCAT('%', c.abbreviation, '%')
        AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
        AND f.filepath LIKE CONCAT('%', l.level, '%')
        AND f.filepath REGEXP CONCAT('[[:<:]]', ?, '[[:>:]]')
      GROUP BY f.sub_area
    `,
    [program_id, area_name],
    (error, rows) => {
      if (error) {
        console.error("Error fetching compliance data:", error);
        return res.status(500).json({ error: "Error fetching compliance data" });
      }

      let counts = {
        new_submission: 0,
        incomplete_review: 0,
        approved: 0,
      };

      rows.forEach((row) => {
        const avg = row.avg_compliance;
        if (avg === 1) {
          counts.new_submission++;
        } else if (avg === 3) {
          counts.approved++;
        } else {
          counts.incomplete_review++;
        }
      });

      const actualTotal = rows.length;
      const missing = expectedTotal - actualTotal;

      res.json({
        new_submission: counts.new_submission,
        incomplete_review: counts.incomplete_review,
        approved: counts.approved,
        missing: missing > 0 ? missing : 0,
      });
    }
  );
});

router.post("/docu/withpath", upload.array("files"), async (req, res) => {
  const { auth_id, subject, description, compliance, sub_area, college_name, program_name, level_name, area_name, upload_at } = req.body;

  if (!req.files || req.files.length === 0) {
    cleanupUploadedFiles(req.files);
    return res.status(400).json({ Status: "No files uploaded or files too large" });
  }

  mysqlConnection.query(`SELECT account_name FROM qams_users WHERE user_id = ?;`, [auth_id], async (error, result) => {
    if (error) {
      console.log(error);
      cleanupUploadedFiles(req.files);
      return res.status(500).json({ Status: "Error fetching author name" });
    }

    if (result.length === 0) {
      cleanupUploadedFiles(req.files);
      return res.status(404).json({ Status: "Author not found" });
    }

    const filePath = path.join(__dirname, "../data", college_name, program_name, level_name, area_name, "/");

    try {
      await fs.ensureDir(filePath);
      const insertedFiles = [];
      const movedFiles = []; // Track successfully moved files for cleanup in case of DB error

      for (const file of req.files) {
        let finalFileName = file.originalname;
        let newFilePath = path.join(filePath, finalFileName);

        // Check if filename already exists and append a number if it does
        let counter = 1;
        let existing;
        while (true) {
          existing = await new Promise((resolve, reject) => {
            mysqlConnection.query("SELECT * FROM qams_files WHERE filename = ? AND filepath = ?", [finalFileName, filePath], (err, results) => {
              if (err) return reject(err);
              resolve(results);
            });
          });

          if (existing.length === 0) {
            break;
          }

          // If file exists, modify the filename and increment counter
          const extension = path.extname(finalFileName);
          const baseName = path.basename(finalFileName, extension);
          finalFileName = `${baseName} (${counter})${extension}`;
          newFilePath = path.join(filePath, finalFileName);
          counter++;
        }

        // Move temp file to target path
        await fs.move(file.path, newFilePath, { overwrite: true });
        movedFiles.push(newFilePath); // Track for cleanup if DB insertion fails

        try {
          // Insert into qams_files only (no file_changes for docu/withpath)
          const result = await new Promise((resolve, reject) => {
            mysqlConnection.query(
              "INSERT INTO qams_files (auth_id, subject, description, compliance, sub_area, filename, filepath, upload_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?);",
              [auth_id, subject, description, compliance, sub_area, finalFileName, filePath, upload_at],
              (err, result) => {
                if (err) return reject(err);
                resolve(result);
              }
            );
          });

          const fileId = result.insertId;
          insertedFiles.push({ file_id: fileId, filename: finalFileName });
        } catch (dbErr) {
          // If DB insertion fails, delete the moved file
          await fs.unlink(newFilePath).catch((err) => console.error(`Failed to delete file ${newFilePath} after DB error:`, err));
          throw dbErr; // Re-throw to be caught by the outer try-catch
        }
      }

      // Emit event after successful upload
      req.app.get("io").emit("files_updated", { type: "created" });
      res.json({ Status: "All files saved successfully", files: insertedFiles });
    } catch (err) {
      console.error("Error during file processing:", err);
      // Attempt to clean up any files that were moved but not successfully added to DB
      for (const filePath of movedFiles) {
        try {
          await fs.unlink(filePath);
        } catch (unlinkErr) {
          console.error(`Failed to clean up file ${filePath}:`, unlinkErr);
        }
      }
      cleanupUploadedFiles(req.files); // Clean up any temp files not yet moved
      res.status(500).json({ Status: "Error processing files", Error: err.message });
    }
  });
});

router.post("/accred/withpath", upload.array("files"), async (req, res) => {
  const { auth_id, subject, description, compliance, sub_area, college_name, program_name, level_name, area_name, upload_at } = req.body;

  if (!req.files || req.files.length === 0) {
    cleanupUploadedFiles(req.files);
    return res.status(400).json({ Status: "No files uploaded or files too large" });
  }

  mysqlConnection.query(`SELECT account_name FROM qams_users WHERE user_id = ?;`, [auth_id], async (error, result) => {
    if (error) {
      console.log(error);
      cleanupUploadedFiles(req.files);
      return res.status(500).json({ Status: "Error fetching author name" });
    }

    if (result.length === 0) {
      cleanupUploadedFiles(req.files);
      return res.status(404).json({ Status: "Author not found" });
    }

    const filePath = path.join(__dirname, "../data", college_name, program_name, level_name, area_name, "/");

    try {
      await fs.ensureDir(filePath);
      const insertedFiles = [];
      const movedFiles = []; // Track successfully moved files for cleanup in case of DB error

      for (const file of req.files) {
        let finalFileName = file.originalname;
        let newFilePath = path.join(filePath, finalFileName);

        // Check if filename already exists and append a number if it does
        let counter = 1;
        let existing;
        while (true) {
          existing = await new Promise((resolve, reject) => {
            mysqlConnection.query("SELECT * FROM qams_files WHERE filename = ? AND filepath = ?", [finalFileName, filePath], (err, results) => {
              if (err) return reject(err);
              resolve(results);
            });
          });

          if (existing.length === 0) {
            break;
          }

          // If file exists, modify the filename and increment counter
          const extension = path.extname(finalFileName);
          const baseName = path.basename(finalFileName, extension);
          finalFileName = `${baseName} (${counter})${extension}`;
          newFilePath = path.join(filePath, finalFileName);
          counter++;
        }

        // Move temp file to target path
        await fs.move(file.path, newFilePath, { overwrite: true });
        movedFiles.push(newFilePath); // Track for cleanup if DB insertion fails

        try {
          // Insert into qams_files and qams_file_changes (for accred/withpath)
          const result = await new Promise((resolve, reject) => {
            mysqlConnection.query(
              "INSERT INTO qams_files (auth_id, subject, description, compliance, sub_area, filename, filepath, upload_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?);",
              [auth_id, subject, description, compliance, sub_area, finalFileName, filePath, upload_at],
              (err, result) => {
                if (err) return reject(err);

                const fileId = result.insertId;

                // For accred/withpath, we DO insert into file_changes
                mysqlConnection.query(
                  "INSERT INTO qams_file_changes (file_id, auth_id, filename, filepath, action) VALUES (?, ?, ?, ?, 'created');",
                  [fileId, auth_id, finalFileName, filePath],
                  (err2) => {
                    if (err2) return reject(err2);
                    resolve(result);
                  }
                );
              }
            );
          });

          const fileId = result.insertId;
          insertedFiles.push({ file_id: fileId, filename: finalFileName });
        } catch (dbErr) {
          // If DB insertion fails, delete the moved file
          await fs.unlink(newFilePath).catch((err) => console.error(`Failed to delete file ${newFilePath} after DB error:`, err));
          throw dbErr; // Re-throw to be caught by the outer try-catch
        }
      }

      // Emit event after successful upload
      req.app.get("io").emit("files_updated", { type: "created" });
      res.json({ Status: "All files saved successfully", files: insertedFiles });
    } catch (err) {
      console.error("Error during file processing:", err);
      // Attempt to clean up any files that were moved but not successfully added to DB
      for (const filePath of movedFiles) {
        try {
          await fs.unlink(filePath);
        } catch (unlinkErr) {
          console.error(`Failed to clean up file ${filePath}:`, unlinkErr);
        }
      }
      cleanupUploadedFiles(req.files); // Clean up any temp files not yet moved
      res.status(500).json({ Status: "Error processing files", Error: err.message });
    }
  });
});

router.post("/withpath_old", upload.single("file"), async (req, res) => {
  const { auth_id, subject, description, sub_area, college_name, program_name, level_name, area_name, subarea_name } = req.body;

  if (!req.file) {
    return res.status(400).json({ Status: "No file uploaded or file too large" });
  }

  mysqlConnection.query(`SELECT account_name FROM qams_users WHERE user_id = ?;`, [auth_id], (error, result) => {
    if (error) {
      console.log(error);
      return res.status(500).json({ Status: "Error fetching author name" });
    }

    if (result.length === 0) {
      return res.status(404).json({ Status: "Author not found" });
    }

    // Construct the directory path
    const filePath = path.join(__dirname, "../data", college_name, program_name, level_name, area_name, subarea_name, "/");

    // Ensure the directory exists
    fs.ensureDir(filePath)
      .then(() => {
        // Use the original filename from the uploaded file
        let finalFileName = req.file.originalname;

        // Move the file to the constructed path with the original name
        const newFilePath = path.join(filePath, finalFileName);

        // Move the file to the specified directory
        fs.move(req.file.path, newFilePath, { overwrite: true })
          .then(() => {
            // Save file details to the database
            mysqlConnection.query(
              "INSERT INTO qams_files (auth_id, subject, description, sub_area, filename, filepath) VALUES (?, ?, ?, ?, ?, ?);",
              [auth_id, subject, description, sub_area, finalFileName, filePath],
              (err) => {
                if (err) {
                  console.log(err);
                  return res.status(500).json({ Status: "Error saving file details" });
                }
                // Emit event after successful upload
                req.app.get("io").emit("files_updated", { type: "created" });
                res.json({ Status: "File saved successfully", filePath: newFilePath });
              }
            );
          })
          .catch((err) => {
            console.error("Error moving file:", err);
            res.status(500).json({ Status: "Error moving file to the specified directory" });
          });
      })
      .catch((err) => {
        console.error("Error ensuring directory:", err);
        res.status(500).json({ Status: "Error ensuring directory exists" });
      });
  });
});

//Create a File with custom name and filepath
router.post("/withpath_old_old", upload.single("file"), async (req, res) => {
  const { auth_id, subject, description, sub_area, college_name, program_name, level_name, area_name, subarea_name, filename } = req.body;

  if (!req.file) {
    return res.status(400).json({ Status: "No file uploaded or file too large" });
  }

  mysqlConnection.query(`SELECT account_name FROM qams_users WHERE user_id = ?;`, [auth_id], (error, result) => {
    if (error) {
      console.log(error);
      return res.status(500).json({ Status: "Error fetching author name" });
    }

    if (result.length === 0) {
      return res.status(404).json({ Status: "Author not found" });
    }

    // Construct the directory path from the given parameters
    const filePath = path.join(__dirname, "../data", college_name, program_name, level_name, area_name, subarea_name, "/");

    // Ensure the directory exists
    fs.ensureDir(filePath)
      .then(() => {
        // Ensure filename ends with ".pdf"
        let finalFileName = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;

        // Check if file with the same name exists, make it unique if needed
        const newFilePath = path.join(filePath, finalFileName);
        if (fs.existsSync(newFilePath)) {
          const uniqueSuffix = Date.now(); // You can use UUID or any unique generator
          finalFileName = `${path.basename(filename, ".pdf")}_${uniqueSuffix}.pdf`;
        }

        const finalFilePath = path.join(filePath, finalFileName);

        // Move the file to the constructed path with the unique name
        fs.move(req.file.path, finalFilePath, { overwrite: true })
          .then(() => {
            // Save file details to the database, store only the directory path in filepath
            mysqlConnection.query(
              "INSERT INTO qams_files (auth_id, subject, description, sub_area, filename, filepath) VALUES (?, ?, ?, ?, ?, ?);",
              [auth_id, subject, description, sub_area, finalFileName, filePath],
              (err) => {
                if (err) {
                  console.log(err);
                  return res.status(500).json({ Status: "Error saving file details" });
                }
                // Emit event after successful upload
                req.app.get("io").emit("files_updated", { type: "created" });
                res.json({ Status: "File saved successfully", filePath: finalFilePath });
              }
            );
          })
          .catch((err) => {
            console.error("Error moving file:", err);
            res.status(500).json({ Status: "Error moving file to the specified directory" });
          });
      })
      .catch((err) => {
        console.error("Error ensuring directory:", err);
        res.status(500).json({ Status: "Error ensuring directory exists" });
      });
  });
});

router.post("/seen/:user_id/:file_changed_id", (req, res) => {
  const { user_id, file_changed_id } = req.params;

  mysqlConnection.query(
    `
    INSERT INTO qams_seen_recent_uploads (user_id, file_changed_id)
    VALUES (?, ?)
    ON DUPLICATE KEY UPDATE seen_at = CURRENT_TIMESTAMP;`,
    [user_id, file_changed_id],
    (error) => {
      if (!error) {
        res.json({ Status: "File upload marked as seen" });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error marking file upload as seen" });
      }
    }
  );
});

router.post("/read/:user_id/:file_id", (req, res) => {
  const { user_id, file_id } = req.params;

  mysqlConnection.query(
    `
    INSERT INTO qams_seen_compliance_changes (user_id, compliance_changed_id)
    VALUES (?, ?)
    ON DUPLICATE KEY UPDATE seen_at = CURRENT_TIMESTAMP;`,
    [user_id, file_id],
    (error) => {
      if (!error) {
        res.json({ Status: "Complaince update marked as seen" });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error marking complaince update as seen" });
      }
    }
  );
});

router.put("/withpath/:file_id", upload.single("file"), async (req, res) => {
  const { file_id } = req.params;
  const { auth_id, subject, description, upload_at } = req.body;

  mysqlConnection.query("SELECT filename, filepath FROM qams_files WHERE file_id = ?;", [file_id], async (error, results) => {
    if (error) {
      console.error("Database Error:", error);
      return res.status(500).json({ Status: "Error fetching file details", Error: error });
    }

    if (results.length === 0) {
      return res.status(404).json({ Status: "File not found" });
    }

    const oldFileName = results[0].filename;
    const filePath = results[0].filepath;
    const oldFileFullPath = path.join(filePath, oldFileName);

    let updatedFileName = oldFileName;

    // If a new file is uploaded
    if (req.file) {
      const originalName = req.file.originalname;
      let base = path.parse(originalName).name;
      let ext = path.parse(originalName).ext;
      let counter = 1;

      let proposedName = originalName;
      let newFileFullPath = path.join(filePath, proposedName);

      // Check for conflict and loop to find available name
      while (true) {
        const [existingFile] = await new Promise((resolve, reject) => {
          mysqlConnection.query("SELECT * FROM qams_files WHERE filename = ? AND filepath = ? AND file_id != ?", [proposedName, filePath, file_id], (err, results) => {
            if (err) return reject(err);
            resolve(results);
          });
        });

        if (!existingFile && !fs.existsSync(newFileFullPath)) break;

        proposedName = `${base} (${counter})${ext}`;
        newFileFullPath = path.join(filePath, proposedName);
        counter++;
      }

      try {
        // Move new file to final location
        await fs.move(req.file.path, newFileFullPath, { overwrite: false });

        // Delete old file if name has changed
        if (oldFileName !== proposedName && fs.existsSync(oldFileFullPath)) {
          const stats = await fs.stat(oldFileFullPath);
          if (stats.isFile()) {
            await fs.unlink(oldFileFullPath);
          }
        }

        updatedFileName = proposedName;
      } catch (err) {
        console.error("Error moving new file:", err);
        await fs.remove(req.file.path); // Clean up temp
        return res.status(500).json({ Status: "Error processing file upload", Error: err.message });
      }
    }

    // Proceed with DB update
    mysqlConnection.query(
      `UPDATE qams_files 
       SET auth_id = ?, subject = ?, description = ?, filename = ?, upload_at = ?, last_mod = NOW()
       WHERE file_id = ?;`,
      [auth_id, subject, description, updatedFileName, upload_at, file_id],
      (updateError) => {
        if (updateError) {
          console.error("Error updating DB:", updateError);
          if (req.file && updatedFileName !== oldFileName) {
            const failedFilePath = path.join(filePath, updatedFileName);
            fs.remove(failedFilePath).catch(() => {});
          }
          return res.status(500).json({ Status: "Database update failed", Error: updateError.message });
        }

        // Log the update
        mysqlConnection.query("INSERT INTO qams_file_changes (file_id, auth_id, filename, filepath, action) VALUES (?, ?, ?, ?, 'updated');", [file_id, auth_id, updatedFileName, filePath]);
        // Emit event after successful update
        req.app.get("io").emit("files_updated", { type: "updated", file_id });
        res.json({ Status: "File updated successfully", fileName: updatedFileName });
      }
    );
  });
});

router.put("/:file_id", async (req, res) => {
  const { file_id } = req.params;
  const { auth_id, subject, description } = req.body;

  mysqlConnection.query("SELECT filename, filepath FROM qams_files WHERE file_id = ?;", [file_id], (error, results) => {
    if (error) {
      console.error("Database Error:", error);
      return res.status(500).json({ Status: "Error fetching file details", Error: error });
    }

    if (results.length === 0) {
      return res.status(404).json({ Status: "File not found" });
    }

    // Keep existing filename and filepath
    const { filename, filepath } = results[0];

    // Update database with new details
    mysqlConnection.query(
      `UPDATE qams_files 
         SET auth_id = ?, subject = ?, description = ?, last_mod = NOW()
         WHERE file_id = ?;`,
      [auth_id, subject, description, file_id],
      (updateError) => {
        if (updateError) {
          console.error("Error updating file details:", updateError);
          return res.status(500).json({ Status: "Error updating file details", Error: updateError });
        }
        res.json({ Status: "File details updated successfully", fileName: filename, filePath: filepath });
        // Emit event after successful update
        req.app.get("io").emit("files_updated", { type: "updated", file_id });
      }
    );
  });
});

router.put("/compliance/:file_id", (req, res) => {
  const { file_id } = req.params;
  const { compliance } = req.body;

  // Fetch the current compliance value before updating
  mysqlConnection.query("SELECT compliance FROM qams_files WHERE file_id = ?;", [file_id], (error, results) => {
    if (error) {
      console.error("Error fetching compliance:", error);
      return res.status(500).json({ Status: "Error fetching compliance" });
    }

    if (results.length === 0) {
      return res.status(404).json({ Status: "File not found" });
    }

    const oldCompliance = results[0].compliance;

    // Update the compliance value in qams_files
    mysqlConnection.query("UPDATE qams_files SET compliance = ? WHERE file_id = ?;", [compliance, file_id], (updateError) => {
      if (updateError) {
        console.error("Error updating compliance:", updateError);
        return res.status(500).json({ Status: "Error updating compliance" });
      }

      // Insert the change into qams_compliance_changes
      mysqlConnection.query("INSERT INTO qams_compliance_changes (file_id, old_compliance, new_compliance) VALUES (?, ?, ?);", [file_id, oldCompliance, compliance], (logError) => {
        if (logError) {
          console.error("Error logging compliance change:", logError);
          return res.status(500).json({ Status: "Error logging compliance change" });
        }
        // Emit event after successful compliance update
        req.app.get("io").emit("files_updated", { type: "compliance_updated", file_id });
        res.json({ Status: "Compliance Updated and Tracked" });
      });
    });
  });
});

router.put("/move/:file_id", async (req, res) => {
  const { file_id } = req.params;
  const { auth_id, college_name, program_name, level_name, area_name } = req.body;

  if (!file_id || !college_name || !program_name || !level_name || !area_name) {
    return res.status(400).json({ Status: "Missing required parameters: file_id, college_name, program_name, level_name, and area_name are required" });
  }

  // First get the current file info to know the original location
  mysqlConnection.query(`SELECT * FROM qams_files WHERE file_id = ?;`, [file_id], async (error, fileResult) => {
    if (error) {
      console.log(error);
      return res.status(500).json({ Status: "Error fetching file information" });
    }

    if (fileResult.length === 0) {
      return res.status(404).json({ Status: "File not found" });
    }

    const originalFile = fileResult[0];
    const originalFilePath = path.join(originalFile.filepath, originalFile.filename);

    try {
      // Construct the new directory path
      const newDirPath = path.join(__dirname, "../data", college_name, program_name, level_name, area_name, "/");

      // Make sure the destination directory exists
      await fs.ensureDir(newDirPath);

      // Get base name and extension of the file
      let baseName = path.basename(originalFile.filename, path.extname(originalFile.filename));
      let ext = path.extname(originalFile.filename);
      let finalFileName = `${baseName}${ext}`;
      let destinationPath = path.join(newDirPath, finalFileName);
      let counter = 1;

      // Check if the file exists in filesystem
      while (fs.existsSync(destinationPath)) {
        finalFileName = `${baseName} (${counter})${ext}`;
        destinationPath = path.join(newDirPath, finalFileName);
        counter++;
      }

      // Also check database for existing file with same name at destination
      const existingFiles = await new Promise((resolve, reject) => {
        mysqlConnection.query("SELECT * FROM qams_files WHERE filename = ? AND filepath = ? AND file_id != ?", [finalFileName, newDirPath, file_id], (err, results) => {
          if (err) return reject(err);
          resolve(results);
        });
      });

      // If exists in DB but not on filesystem, continue incrementing counter
      if (existingFiles.length > 0) {
        while (true) {
          finalFileName = `${baseName} (${counter})${ext}`;
          destinationPath = path.join(newDirPath, finalFileName);

          // Check both filesystem and database
          const fileExists = fs.existsSync(destinationPath);
          const dbExists = await new Promise((resolve, reject) => {
            mysqlConnection.query("SELECT * FROM qams_files WHERE filename = ? AND filepath = ? AND file_id != ?", [finalFileName, newDirPath, file_id], (err, results) => {
              if (err) return reject(err);
              resolve(results.length > 0);
            });
          });

          if (!fileExists && !dbExists) break;
          counter++;
        }
      }

      // Move the file to the new location
      await fs.move(originalFilePath, destinationPath, { overwrite: false });

      // Update the database record
      await new Promise((resolve, reject) => {
        mysqlConnection.query("UPDATE qams_files SET filepath = ?, filename = ? WHERE file_id = ?;", [newDirPath, finalFileName, file_id], (err, result) => {
          if (err) return reject(err);
          resolve(result);
        });
      });

      // Record this change in the file_changes table
      await new Promise((resolve, reject) => {
        mysqlConnection.query("INSERT INTO qams_file_changes (file_id, auth_id, filename, filepath, action) VALUES (?, ?, ?, ?, 'moved');", [file_id, auth_id, finalFileName, newDirPath], (err) => {
          if (err) return reject(err);
          resolve();
        });
      });

      // Emit event after successful move
      req.app.get("io").emit("files_updated", { type: "moved", file_id });
      res.json({
        Status: "File moved successfully",
        file: {
          file_id: file_id,
          filename: finalFileName,
          new_filepath: newDirPath,
          old_filepath: originalFile.filepath,
        },
      });
    } catch (err) {
      console.error("Error during file move:", err);
      res.status(500).json({ Status: "Error moving file", Error: err.message });
    }
  });
});

// Combined route for accreditations
router.put("/archive/:college_name/:program_name/:level_name/:area_name", (req, res) => {
  const { college_name, program_name, level_name, area_name } = req.params;

  // Construct the folder path based on the hierarchy
  const folderPath = path.join(_dirname, "../data", college_name, program_name, level_name, area_name) + "\\"; // Add trailing backslash

  // Fetch database metadata for
  mysqlConnection.query(
    `
    UPDATE qams_files SET archived = TRUE WHERE filepath = ?;
            
    `,
    [folderPath],
    (error) => {
      if (!error) {
        // Emit event after successful archive
        req.app.get("io").emit("files_updated", { type: "archived" });
        res.json({ Status: "File archived successfully" });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error archiving file" });
      }
    }
  );
});

// Combined route for accreditations
router.put("/recover/:college_name/:program_name/:level_name/:area_name", (req, res) => {
  const { college_name, program_name, level_name, area_name } = req.params;

  // Construct the folder path based on the hierarchy
  const folderPath = path.join(_dirname, "../data", college_name, program_name, level_name, area_name) + "\\"; // Add trailing backslash

  // Fetch database metadata for
  mysqlConnection.query(
    `
    UPDATE qams_files SET archived = FALSE WHERE filepath = ?;
            
    `,
    [folderPath],
    (error) => {
      if (!error) {
        // Emit event after successful recover
        req.app.get("io").emit("files_updated", { type: "recovered" });
        res.json({ Status: "File recovered successfully" });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error recovering file" });
      }
    }
  );
});

// Archive file
router.put("/archive/:file_id", (req, res) => {
  const { file_id } = req.params;

  mysqlConnection.query("UPDATE qams_files SET archived = TRUE WHERE file_id = ?;", [file_id], (error) => {
    if (!error) {
      // Emit event after successful archive
      req.app.get("io").emit("files_updated", { type: "archived", file_id });
      res.json({ Status: "File archived successfully" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error archiving file" });
    }
  });
});

// Recover file
router.put("/recover/:file_id", (req, res) => {
  const { file_id } = req.params;

  mysqlConnection.query("UPDATE qams_files SET archived = FALSE WHERE file_id = ?;", [file_id], (error) => {
    if (!error) {
      // Emit event after successful recover
      req.app.get("io").emit("files_updated", { type: "recovered", file_id });
      res.json({ Status: "File recover successfully" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error unarchiving file" });
    }
  });
});

module.exports = router;
