const { Router } = require("express");
const router = Router();
const fs = require("fs");
const path = require("path");
const express = require("express");
const mysqlConnection = require("../database/database");
const multer = require("multer");
const crypto = require("crypto");
const { authenticateToken } = require("../utils/authMiddleware");
const SIGNED_URL_SECRET = process.env.SIGNED_URL_SECRET || "thisc0deispr0grammedby@marloubonquin!";

// Set up multer to store files under the program abbreviation
const storage = multer.diskStorage({
  destination: async (req, file, cb) => {
    const { coll_id, abbreviation } = req.body;

    // Fetch the college abbreviation using coll_id
    mysqlConnection.query("SELECT abbreviation FROM qams_college WHERE college_id = ?;", [coll_id], (error, result) => {
      if (error || result.length === 0) {
        return cb(new Error("Error fetching college abbreviation"), null);
      }

      const collegeAbbreviation = result[0].abbreviation;
      const destPath = path.join(__dirname, "../data", collegeAbbreviation, abbreviation);

      fs.mkdir(destPath, { recursive: true }, (err) => {
        if (err) {
          return cb(err, null);
        }
        cb(null, destPath);
      });
    });
  },
  filename: (req, file, cb) => {
    cb(null, file.originalname);
  },
});

const upload = multer({ storage });

// Middleware to serve static files
function generateSignedUrl(filename, coll_id, abbreviation, expiresInSeconds = 300) {
  // 5 minutes
  const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const data = `${filename}:${coll_id}:${abbreviation}:${expires}`;
  const signature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  return `view/${encodeURIComponent(filename)}?coll_id=${coll_id}&abbreviation=${encodeURIComponent(abbreviation)}&expires=${expires}&signature=${signature}`;
}

// Middleware to verify signed URL
function verifySignedUrl(filename, coll_id, abbreviation, expires, signature) {
  const now = Math.floor(Date.now() / 1000);
  if (now > Number(expires)) return false;
  const data = `${filename}:${coll_id}:${abbreviation}:${expires}`;
  const expectedSignature = crypto.createHmac("sha256", SIGNED_URL_SECRET).update(data).digest("hex");
  return signature === expectedSignature;
}

router.get("/view/:filename", (req, res) => {
  const { filename } = req.params;
  const { coll_id, abbreviation, expires, signature, generate } = req.query;

  // If ?generate=true is passed, return a signed URL
  if (generate === "true") {
    if (!coll_id || !abbreviation) {
      return res.status(400).json({ Status: "Missing required parameters" });
    }
    const signedUrl = generateSignedUrl(filename, coll_id, abbreviation);
    return res.json({ signedUrl });
  }

  // Require signed URL params
  if (!coll_id || !abbreviation || !expires || !signature) {
    return res.status(400).json({ Status: "Missing required parameters" });
  }

  // Verify the signed URL
  if (!verifySignedUrl(filename, coll_id, abbreviation, expires, signature)) {
    return res.status(403).json({ Status: "Invalid or expired signed URL" });
  }

  // Fetch the college abbreviation using coll_id
  mysqlConnection.query("SELECT abbreviation FROM qams_college WHERE college_id = ?;", [coll_id], (error, result) => {
    if (error || result.length === 0) {
      return res.status(500).json({ Status: "Error fetching college abbreviation" });
    }

    const collegeAbbreviation = result[0].abbreviation;
    const filePath = path.join(__dirname, "../data", collegeAbbreviation, abbreviation, filename);

    // Check if file exists before sending it
    fs.access(filePath, fs.constants.F_OK, (err) => {
      if (err) {
        return res.status(404).json({ Status: "File not found" });
      }

      res.sendFile(filePath, (err) => {
        if (err) {
          console.log(err);
          res.status(500).json({ Status: "Error viewing file" });
        }
      });
    });
  });
});

router.use((req, res, next) => {
  // Allow the public file view route
  if (req.method === "GET" && req.path.startsWith("/view/")) {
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

//SELECT * FROM qams_programs WHERE archived = FALSE;
//SELECT * FROM qams_programs WHERE 1 <> 1

// Get all programs
router.get("/all", (req, res) =>
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.abbreviation AS college_abbrev, 
            DATE_FORMAT(a.date_created, '%Y-%m-%d') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.date_issued, '%Y-%m-%d') AS date_issued
        FROM 
            qams_programs AS a 
        LEFT JOIN 
            qams_college AS b ON a.coll_id = b.college_id 
        WHERE 
            a.archived = FALSE;
            `,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching programs" });
      }
    }
  )
);

// Get archived programs with LEFT JOIN
router.get("/archived", (req, res) =>
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.abbreviation AS college_abbrev,
            DATE_FORMAT(a.date_created, '%Y-%m-%d') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.date_issued, '%Y-%m-%d') AS date_issued
        FROM 
            qams_programs AS a 
        LEFT JOIN 
            qams_college AS b ON a.coll_id = b.college_id 
        WHERE 
            a.archived = TRUE;`,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching archived programs" });
      }
    }
  )
);

// Get accredited programs with LEFT JOIN
router.get("/accredit", (req, res) =>
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.abbreviation AS college_abbrev,
            DATE_FORMAT(a.date_created, '%Y-%m-%d') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.date_issued, '%Y-%m-%d') AS date_issued
        FROM 
            qams_programs AS a 
        LEFT JOIN 
            qams_college AS b ON a.coll_id = b.college_id 
        WHERE 
            a.status IN (1, 2, 3, 4) AND a.archived = FALSE;`,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching accredited programs" });
      }
    }
  )
);

// Get total college
router.get("/total", (req, res) => {
  mysqlConnection.query("SELECT COUNT(*) AS count FROM qams_programs WHERE archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json({ count: rows[0].count });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching total document" });
    }
  });
});

// Get certified programs and count
router.get("/certified/count", (req, res) => {
  mysqlConnection.query('SELECT COUNT(*) AS count FROM qams_programs WHERE copc_status = "Certified" AND archived = FALSE;', (error, rows) => {
    if (!error) {
      res.json({ count: rows[0].count });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching certified count" });
    }
  });
});

// Get non-certified programs and count
router.get("/notcertified/count", (req, res) => {
  mysqlConnection.query('SELECT COUNT(*) AS count FROM qams_programs WHERE copc_status = "Not Certified" AND archived = FALSE;', (error, rows) => {
    if (!error) {
      res.json({ count: rows[0].count });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching non-certified count" });
    }
  });
});

// Get accredited programs
router.get("/accredited", (req, res) => {
  mysqlConnection.query("SELECT COUNT(*) AS count FROM qams_programs WHERE status IN (2, 3, 4, 5) AND archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json({ count: rows[0].count });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching status count" });
    }
  });
});

// Get non accredited programs
router.get("/nonaccredited", (req, res) => {
  mysqlConnection.query("SELECT COUNT(*) AS count FROM qams_programs WHERE status IN (1) AND archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json({ count: rows[0].count });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching status count" });
    }
  });
});

// Get programs by collegeId
router.get("/college/:coll_id", (req, res) => {
  const { coll_id } = req.params;
  mysqlConnection.query(
    `
        SELECT 
            p.*, 
            c.abbreviation AS college_abbrev, 
            DATE_FORMAT(p.date_created, '%Y-%m-%d') AS date_created, 
            DATE_FORMAT(p.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(p.date_issued, '%Y-%m-%d') AS date_issued
        FROM 
            qams_programs AS p
        LEFT JOIN 
            qams_college AS c ON p.coll_id = c.college_id 
        WHERE 
            p.coll_id = ? AND p.archived = FALSE;
    `,
    [coll_id],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching programs for the specified college" });
      }
    }
  );
});

// Get complied programs
router.get("/complied", (req, res) => {
  mysqlConnection.query(
    `
    SELECT DISTINCT
        p.*,
        c.abbreviation AS college_abbrev, 
        DATE_FORMAT(p.date_created, '%Y-%m-%d') AS date_created, 
        DATE_FORMAT(p.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
        DATE_FORMAT(p.date_issued, '%Y-%m-%d') AS date_issued
    FROM 
        qams_files AS f
    LEFT JOIN 
        qams_programs AS p ON f.filepath LIKE CONCAT('%', p.abbreviation, '%')
    LEFT JOIN
        qams_levels AS l ON p.program_id = l.prog_id
    LEFT JOIN
        qams_college AS c ON p.coll_id = c.college_id
    LEFT JOIN
	      qams_areas AS a ON l.level_id = a.lvl_id
    WHERE 
        f.archived = FALSE
    AND (
        (p.status = 2 AND l.level = 'Level 1') OR
        (p.status = 3 AND l.level = 'Level 2') OR
        (p.status = 4 AND l.level = 'Level 3') OR
        (p.status = 5 AND l.level = 'Level 4')
        )
    AND f.filepath LIKE CONCAT('%', c.abbreviation, '%')
    AND f.filepath LIKE CONCAT('%', l.level, '%')
    AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]');

    `,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching programs for the specified college" });
      }
    }
  );
});

// Get recent status programs
router.get("/recent_status", (req, res) => {
  mysqlConnection.query(
    `
    SELECT DISTINCT
        q.*,
        p.program
    FROM 
        qams_programs_levels q
    LEFT JOIN 
        qams_programs AS p ON p.program_id = q.program_id
    INNER JOIN 
        ( SELECT program_id, MAX(changed_at) AS max_changed
    FROM 
        qams_programs_levels
    GROUP BY 
        program_id) latest
    ON 
        q.program_id = latest.program_id AND q.changed_at = latest.max_changed
    ORDER BY q.program_id ASC;
    `,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching programs for the specified college" });
      }
    }
  );
});

// Get program by ID
router.get("/:program_id", (req, res) => {
  const { program_id } = req.params;
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.abbreviation AS college_abbrev, 
            DATE_FORMAT(a.date_created, '%Y-%m-%d') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod,
            DATE_FORMAT(a.date_issued, '%Y-%m-%d') AS date_issued
        FROM 
            qams_programs AS a 
        LEFT JOIN 
            qams_college AS b ON a.coll_id = b.college_id 
        WHERE 
            a.program_id = ?;
    `,
    [program_id],
    (error, rows) => {
      if (!error) {
        res.json(rows.length > 0 ? rows[0] : { Status: "Program not found" });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching program" });
      }
    }
  );
});

router.post("/", upload.single("copc_file"), (req, res) => {
  if (!req.body.coll_id || !req.body.program || !req.body.abbreviation) {
    return res.status(400).json({ Status: "Missing required fields" });
  }

  const { coll_id, program, abbreviation, copc_status, date_created, date_issued, copc_number } = req.body;
  const copc_file = req.file ? req.file.filename : null;

  mysqlConnection.query(
    "INSERT INTO qams_programs (coll_id, program, abbreviation, copc_status, date_created, copc_file, date_issued, copc_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?);",
    [coll_id, program, abbreviation, copc_status, date_created, copc_file, date_issued, copc_number],
    (error, results) => {
      if (error) {
        console.error("Error saving program:", error);
        return res.status(500).json({ Status: "Error saving program", Error: error.message });
      }

      const programId = results.insertId; // Get the program ID from the results

      mysqlConnection.query("SELECT abbreviation FROM qams_college WHERE college_id = ?;", [coll_id], (error, result) => {
        if (error) {
          console.error("Error fetching college abbreviation:", error);
          return res.status(500).json({ Status: "Error fetching college abbreviation", Error: error.message });
        }

        if (result.length === 0) {
          return res.status(404).json({ Status: "College not found" });
        }

        const college_abbrev = result[0].abbreviation;

        createProgramFolders(college_abbrev, abbreviation, programId, (folderError) => {
          if (folderError) {
            return res.status(500).json({
              Status: "Error creating folders",
              Error: folderError.message,
            });
          }

          const levels = ["Level 1", "Level 2", "Level 3", "Level 4"];
          const areas = ["Area I", "Area II", "Area III", "Area IV", "Area V", "Area VI", "Area VII", "Area VIII", "Area IX", "Area X", "Compliance"];

          const levelInserts = levels.map((level) => [programId, level]);

          mysqlConnection.query("INSERT INTO qams_levels (prog_id, level) VALUES ?;", [levelInserts], (levelError, levelResults) => {
            if (levelError) {
              console.error("Error inserting levels:", levelError);
              return res.status(500).json({ Status: "Error inserting levels", Error: levelError.message });
            }

            // Get the inserted level IDs
            mysqlConnection.query("SELECT level_id FROM qams_levels WHERE prog_id = ? ORDER BY level_id ASC;", [programId], (levelIdError, levelIdResults) => {
              if (levelIdError) {
                console.error("Error fetching level IDs:", levelIdError);
                return res.status(500).json({ Status: "Error fetching level IDs", Error: levelIdError.message });
              }

              // Prepare area inserts for each level
              const areaInserts = [];
              levelIdResults.forEach((levelRow) => {
                areas.forEach((area) => {
                  areaInserts.push([levelRow.level_id, area]);
                });
              });

              // Insert areas with the corresponding level_id
              mysqlConnection.query("INSERT INTO qams_areas (lvl_id, area) VALUES ?;", [areaInserts], (areaError, areaResults) => {
                if (areaError) {
                  console.error("Error inserting areas:", areaError);
                  return res.status(500).json({ Status: "Error inserting areas", Error: areaError.message });
                }

                // Emit event after successful program creation
                req.app.get("io").emit("programs_updated", { type: "created", program_id: programId });

                res.json({
                  Status: "Program saved",
                  CollegeAbbreviation: college_abbrev,
                  Message: "Folders, levels, and areas created successfully",
                });
              });
            });
          });
        });
      });
    }
  );
});

function createProgramFolders(college_abbrev, abbreviation, programId, callback) {
  const baseDir = path.join(__dirname, "../data", college_abbrev, abbreviation);

  try {
    if (!fs.existsSync(baseDir)) {
      fs.mkdirSync(baseDir, { recursive: true });
    }

    const levels = ["Level 1", "Level 2", "Level 3", "Level 4"];
    const areas = ["Area I", "Area II", "Area III", "Area IV", "Area V", "Area VI", "Area VII", "Area VIII", "Area IX", "Area X", "Compliance"];

    for (const level of levels) {
      const levelDir = path.join(baseDir, level);
      if (!fs.existsSync(levelDir)) {
        fs.mkdirSync(levelDir, { recursive: true });
      }

      for (const area of areas) {
        const areaDir = path.join(levelDir, area);
        if (!fs.existsSync(areaDir)) {
          fs.mkdirSync(areaDir, { recursive: true });
        }
      }
    }

    callback(null);
  } catch (error) {
    console.error("Error creating folders:", error);
    callback(error);
  }
}

router.put("/withfile/:program_id", upload.single("copc_file"), (req, res) => {
  const { program_id } = req.params;
  const { coll_id, program, abbreviation, copc_status, date_created, date_issued, copc_number } = req.body;
  const newCopcFile = req.file ? req.file.filename : null;
  const newFilePath = req.file ? req.file.path : null; // Store the file path for potential cleanup

  // Step 1: Fetch the current program details (including abbreviation)
  mysqlConnection.query("SELECT coll_id, abbreviation AS old_abbreviation, copc_file FROM qams_programs WHERE program_id = ?;", [program_id], (error, result) => {
    if (error || result.length === 0) {
      // Delete the newly uploaded file if there was an error
      if (newCopcFile && newFilePath) {
        fs.unlink(newFilePath, (unlinkErr) => {
          if (unlinkErr) console.error("Error deleting newly uploaded file:", unlinkErr);
        });
      }
      return res.status(500).json({ Status: "Error fetching program details" });
    }

    const { coll_id: oldCollId, old_abbreviation, copc_file: oldCopcFile } = result[0];

    // Step 2: Fetch old and new college abbreviations
    mysqlConnection.query("SELECT college_id, abbreviation FROM qams_college WHERE college_id IN (?, ?);", [oldCollId, coll_id], (error, collegeResults) => {
      if (error || collegeResults.length === 0) {
        // Delete the newly uploaded file if there was an error
        if (newCopcFile && newFilePath) {
          fs.unlink(newFilePath, (unlinkErr) => {
            if (unlinkErr) console.error("Error deleting newly uploaded file:", unlinkErr);
          });
        }
        console.error("Error fetching college abbreviations:", error);
        return res.status(500).json({ Status: "Error fetching college abbreviations" });
      }

      let oldCollegeAbbreviation = "",
        newCollegeAbbreviation = "";
      collegeResults.forEach((row) => {
        if (row.college_id == oldCollId) oldCollegeAbbreviation = row.abbreviation;
        if (row.college_id == coll_id) newCollegeAbbreviation = row.abbreviation;
      });

      if (!oldCollegeAbbreviation || !newCollegeAbbreviation || !abbreviation) {
        // Delete the newly uploaded file if there was an error
        if (newCopcFile && newFilePath) {
          fs.unlink(newFilePath, (unlinkErr) => {
            if (unlinkErr) console.error("Error deleting newly uploaded file:", unlinkErr);
          });
        }
        return res.status(500).json({ Status: "Error: College abbreviation or program abbreviation is missing" });
      }

      const oldPath = path.join(__dirname, "../data", oldCollegeAbbreviation, old_abbreviation);
      const newPath = path.join(__dirname, "../data", newCollegeAbbreviation, abbreviation);

      // Step 3: Update program info
      mysqlConnection.query(
        "UPDATE qams_programs SET coll_id = ?, program = ?, abbreviation = ?, copc_status = ?, copc_file = ?, date_created = ?, date_issued = ?, copc_number = ? WHERE program_id = ?;",
        [coll_id, program, abbreviation, copc_status, newCopcFile, date_created, date_issued, copc_number, program_id],
        (error) => {
          if (error) {
            // Delete the newly uploaded file if there was an error in the update
            if (newCopcFile && newFilePath) {
              fs.unlink(newFilePath, (unlinkErr) => {
                if (unlinkErr) console.error("Error deleting newly uploaded file:", unlinkErr);
              });
            }
            console.error("Error updating program:", error);
            return res.status(500).json({ Status: "Error updating program" });
          }

          // Step 4: Delete old copc_file if replaced
          if (newCopcFile && oldCopcFile) {
            const oldFilePath = path.join(oldPath, oldCopcFile);
            fs.unlink(oldFilePath, (unlinkErr) => {
              if (unlinkErr && unlinkErr.code !== "ENOENT") {
                console.error("Error deleting previous file:", unlinkErr);
              }
            });
          }

          // Step 5: Rename folder if needed
          const shouldMoveFolder = oldCollId !== coll_id || old_abbreviation !== abbreviation;
          if (shouldMoveFolder && oldPath !== newPath) {
            fs.access(oldPath, fs.constants.F_OK, (err) => {
              if (!err) {
                fs.rename(oldPath, newPath, (renameErr) => {
                  if (renameErr) {
                    // Delete the newly uploaded file if there was an error moving folders
                    if (newCopcFile && newFilePath) {
                      fs.unlink(newFilePath, (unlinkErr) => {
                        if (unlinkErr) console.error("Error deleting newly uploaded file:", unlinkErr);
                      });
                    }
                    console.error("Error renaming folder:", renameErr);
                    return res.status(500).json({ Status: "Error moving program folders" });
                  }
                  // Emit event after successful update
                  req.app.get("io").emit("programs_updated", { type: "updated", program_id });
                  res.json({ Status: "Program Updated", CollegeAbbreviation: newCollegeAbbreviation });
                });
              } else {
                // Emit event after successful update
                req.app.get("io").emit("programs_updated", { type: "updated", program_id });
                res.json({ Status: "Program Updated", CollegeAbbreviation: newCollegeAbbreviation });
              }
            });
          } else {
            // Emit event after successful update
            req.app.get("io").emit("programs_updated", { type: "updated", program_id });
            res.json({ Status: "Program Updated", CollegeAbbreviation: newCollegeAbbreviation });
          }
        }
      );
    });
  });
});

router.put("/:program_id", (req, res) => {
  const { program_id } = req.params;
  const { coll_id, program, abbreviation, copc_status, date_created, date_issued, copc_number } = req.body;

  // Step 1: Fetch the current program details (including abbreviation)
  mysqlConnection.query("SELECT coll_id, abbreviation AS old_abbreviation FROM qams_programs WHERE program_id = ?;", [program_id], (error, result) => {
    if (error || result.length === 0) {
      return res.status(500).json({ Status: "Error fetching program details" });
    }

    const { coll_id: oldCollId, old_abbreviation } = result[0];

    // Step 2: Fetch old and new college abbreviations
    mysqlConnection.query("SELECT college_id, abbreviation FROM qams_college WHERE college_id IN (?, ?);", [oldCollId, coll_id], (error, collegeResults) => {
      if (error || collegeResults.length === 0) {
        console.error("Error fetching college abbreviations:", error);
        return res.status(500).json({ Status: "Error fetching college abbreviations" });
      }

      let oldCollegeAbbreviation = "",
        newCollegeAbbreviation = "";
      collegeResults.forEach((row) => {
        if (row.college_id == oldCollId) oldCollegeAbbreviation = row.abbreviation;
        if (row.college_id == coll_id) newCollegeAbbreviation = row.abbreviation;
      });

      if (!oldCollegeAbbreviation || !newCollegeAbbreviation || !abbreviation) {
        return res.status(500).json({ Status: "Error: College abbreviation or program abbreviation is missing" });
      }

      const oldPath = path.join(__dirname, "../data", oldCollegeAbbreviation, old_abbreviation);
      const newPath = path.join(__dirname, "../data", newCollegeAbbreviation, abbreviation);

      // Step 3: Update program info
      mysqlConnection.query(
        "UPDATE qams_programs SET coll_id = ?, program = ?, abbreviation = ?, copc_status = ?, date_created = ?, date_issued = ?, copc_number = ? WHERE program_id = ?;",
        [coll_id, program, abbreviation, copc_status, date_created, date_issued, copc_number, program_id],
        (error) => {
          if (error) {
            console.error("Error updating program:", error);
            return res.status(500).json({ Status: "Error updating program" });
          }

          // Step 4: Rename folder if needed
          const shouldMoveFolder = oldCollId !== coll_id || old_abbreviation !== abbreviation;
          if (shouldMoveFolder && oldPath !== newPath) {
            fs.access(oldPath, fs.constants.F_OK, (err) => {
              if (!err) {
                fs.rename(oldPath, newPath, (renameErr) => {
                  if (renameErr) {
                    console.error("Error renaming folder:", renameErr);
                    return res.status(500).json({ Status: "Error moving program folders" });
                  }
                  // Emit event after successful update
                  req.app.get("io").emit("programs_updated", { type: "updated", program_id });
                  res.json({ Status: "Program Updated", CollegeAbbreviation: newCollegeAbbreviation });
                });
              } else {
                // Emit event after successful update
                req.app.get("io").emit("programs_updated", { type: "updated", program_id });
                res.json({ Status: "Program Updated", CollegeAbbreviation: newCollegeAbbreviation });
              }
            });
          } else {
            // Emit event after successful update
            req.app.get("io").emit("programs_updated", { type: "updated", program_id });
            res.json({ Status: "Program Updated", CollegeAbbreviation: newCollegeAbbreviation });
          }
        }
      );
    });
  });
});

// Archive program
router.delete("/archive/:program_id", (req, res) => {
  const { program_id } = req.params;
  mysqlConnection.query("UPDATE qams_programs SET archived = TRUE WHERE program_id = ?;", [program_id], (error) => {
    if (!error) {
      // Emit event after successful archive
      req.app.get("io").emit("programs_updated", { type: "archived", program_id });
      res.json({ Status: "Program archived" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error archiving program" });
    }
  });
});

// Permanently delete program
router.delete("/delete/:program_id", (req, res) => {
  const { program_id } = req.params;
  mysqlConnection.query("DELETE FROM qams_programs WHERE program_id = ?;", [program_id], (error) => {
    if (!error) {
      // Emit event after successful delete
      req.app.get("io").emit("programs_updated", { type: "deleted", program_id });
      res.json({ Status: "Program permanently deleted" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error permanently deleting program" });
    }
  });
});

//Recover program
router.put("/recover/:program_id", (req, res) => {
  const { program_id } = req.params;
  mysqlConnection.query("UPDATE qams_programs SET archived = FALSE WHERE program_id = ?;", [program_id], (error) => {
    if (!error) {
      // Emit event after successful recover
      req.app.get("io").emit("programs_updated", { type: "recovered", program_id });
      res.json({ Status: "Program Recovered" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error recovering program" });
    }
  });
});

// Promote program status and log the change
router.put("/promote/:program_id", (req, res) => {
  const { program_id } = req.params;

  mysqlConnection.query("SELECT status FROM qams_programs WHERE program_id = ?;", [program_id], (err, results) => {
    if (err || results.length === 0) {
      return res.status(404).json({ Status: "Program not found" });
    }

    const oldStatus = results[0].status;
    const newStatus = oldStatus + 1;

    mysqlConnection.query("UPDATE qams_programs SET status = ? WHERE program_id = ?;", [newStatus, program_id], (updateErr) => {
      if (updateErr) {
        console.log(updateErr);
        return res.status(500).json({ Status: "Error promoting status" });
      }

      mysqlConnection.query("INSERT INTO qams_programs_levels (program_id, old_status, new_status) VALUES (?, ?, ?);", [program_id, oldStatus, newStatus], (insertErr) => {
        if (insertErr) {
          console.log(insertErr);
          return res.status(500).json({ Status: "Error logging promotion" });
        }

        res.json({ Status: "Status promoted and logged" });
      });
    });
  });
});

// Demote program status and log the change
router.put("/demote/:program_id", (req, res) => {
  const { program_id } = req.params;

  mysqlConnection.query("SELECT status FROM qams_programs WHERE program_id = ?;", [program_id], (err, results) => {
    if (err || results.length === 0) {
      return res.status(404).json({ Status: "Program not found" });
    }

    const oldStatus = results[0].status;
    const newStatus = oldStatus - 1;

    mysqlConnection.query("UPDATE qams_programs SET status = ? WHERE program_id = ?;", [newStatus, program_id], (updateErr) => {
      if (updateErr) {
        console.log(updateErr);
        return res.status(500).json({ Status: "Error demoting status" });
      }

      mysqlConnection.query("INSERT INTO qams_programs_levels (program_id, old_status, new_status) VALUES (?, ?, ?);", [program_id, oldStatus, newStatus], (insertErr) => {
        if (insertErr) {
          console.log(insertErr);
          return res.status(500).json({ Status: "Error logging demotion" });
        }

        res.json({ Status: "Status demoted and logged" });
      });
    });
  });
});

// Retain program status and log the unchanged value
router.put("/retain/:program_id", (req, res) => {
  const { program_id } = req.params;

  // First, fetch the current status
  mysqlConnection.query("SELECT status FROM qams_programs WHERE program_id = ?;", [program_id], (err, results) => {
    if (err || results.length === 0) {
      return res.status(404).json({ Status: "Program not found" });
    }

    const currentStatus = results[0].status;

    // Archive the related files
    const archiveQuery = `
        UPDATE qams_files f
        LEFT JOIN qams_programs p ON f.filepath LIKE CONCAT('%', p.abbreviation, '%')
        LEFT JOIN qams_levels l ON p.program_id = l.prog_id
        LEFT JOIN qams_college c ON p.coll_id = c.college_id
        LEFT JOIN qams_areas a ON l.level_id = a.lvl_id
        SET f.archived = TRUE
        WHERE 
          p.program_id = ?
          AND f.archived = FALSE
          AND (
            (p.status = 2 AND l.level = 'Level 1') OR
            (p.status = 3 AND l.level = 'Level 2') OR
            (p.status = 4 AND l.level = 'Level 3') OR
            (p.status = 5 AND l.level = 'Level 4')
          )
          AND f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]');
      `;

    mysqlConnection.query(archiveQuery, [program_id], (archiveErr, result) => {
      if (archiveErr) {
        console.log(archiveErr);
        return res.status(500).json({ Status: "Error archiving files" });
      }

      // Then insert the status log
      mysqlConnection.query("INSERT INTO qams_programs_levels (program_id, old_status, new_status) VALUES (?, ?, ?);", [program_id, currentStatus, currentStatus], (insertErr) => {
        if (insertErr) {
          console.log(insertErr);
          return res.status(500).json({ Status: "Error logging retained status" });
        }

        res.json({
          Status: "Files archived and status retained",
          AffectedFiles: result.affectedRows,
        });
      });
    });
  });
});

module.exports = router;
