const { Router } = require("express");
const router = Router();
const fs = require("fs");
const path = require("path");
const mysqlConnection = require("../database/database");

// Add this middleware to prevent caching for all announcement routes
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Test route
router.get("/", (req, res) => {
  res.status(200).json("Server on 3000 and database is connected");
});

// Get all colleges
router.get("/all", (req, res) =>
  mysqlConnection.query(
    "SELECT *, DATE_FORMAT(date_created, '%Y-%m-%d') AS date_created, DATE_FORMAT(last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod FROM qams_college WHERE archived = FALSE;",
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching colleges" });
      }
    }
  )
);

router.get("/accreditor", (req, res) => {
  const query = `
    SELECT DISTINCT c.* 
    FROM qams_college c
    JOIN qams_users u ON c.abbreviation = u.designation
    WHERE u.user_type = 7 AND u.archived = FALSE;
  `;

  mysqlConnection.query(query, (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching colleges" });
    }
  });
});

router.get("/collegeareas", (req, res) => {
  const query = `
    SELECT DISTINCT c.* 
    FROM qams_college c
    JOIN qams_users u 
    ON c.abbreviation = SUBSTRING_INDEX(u.designation, ',', 1)
    WHERE u.user_type = 6
      AND u.archived = FALSE;
  `;

  mysqlConnection.query(query, (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching colleges" });
    }
  });
});

// Get all colleges with abbreviation and date_created
router.get("/folder", (req, res) =>
  mysqlConnection.query("SELECT abbreviation, date_created FROM qams_college WHERE archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching colleges" });
    }
  })
);

// Get total college
router.get("/total", (req, res) => {
  mysqlConnection.query("SELECT COUNT(*) AS count FROM qams_college WHERE archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json({ count: rows[0].count });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching total document" });
    }
  });
});

// Get archived colleges
router.get("/archived", (req, res) =>
  mysqlConnection.query("SELECT * FROM qams_college WHERE archived = TRUE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching archived colleges" });
    }
  })
);

// Get college by ID
router.get("/:college_id", (req, res) => {
  const { college_id } = req.params;
  mysqlConnection.query("SELECT * FROM qams_college WHERE college_id = ?;", [college_id], (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching college" });
    }
  });
});

// Create new college
router.post("/", (req, res) => {
  const { college, abbreviation, date_created } = req.body;
  mysqlConnection.query("INSERT INTO qams_college (college, abbreviation, date_created) VALUES (?, ?, ?);", [college, abbreviation, date_created], (error) => {
    if (!error) {
      // Folder creation logic
      const folderPath = path.join(__dirname, "../data", abbreviation);

      // Ensure the folder structure exists
      fs.mkdir(folderPath, { recursive: true }, (err) => {
        if (err) {
          console.error("Error creating folder:", err);
          res.status(500).json({ Status: "College saved, but folder creation failed" });
        } else {
          // Emit event after successful insert
          req.app.get("io").emit("colleges_updated", { type: "created" });
          res.json({ Status: "College saved and folder created" });
        }
      });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error saving college" });
    }
  });
});

// Update college
router.put("/:college_id", (req, res) => {
  const { college_id } = req.params;
  const { college, abbreviation, date_created } = req.body;
  mysqlConnection.query("UPDATE qams_college SET college = ?, abbreviation = ?, date_created = ? WHERE college_id = ?;", [college, abbreviation, date_created, college_id], (error) => {
    if (!error) {
      // Emit event after successful update
      req.app.get("io").emit("colleges_updated", { type: "updated", college_id });
      res.json({ Status: "College Updated" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error updating college" });
    }
  });
});

// Archive college
router.delete("/archive/:college_id", (req, res) => {
  const { college_id } = req.params;
  mysqlConnection.query("UPDATE qams_college SET archived = TRUE WHERE college_id = ?;", [college_id], (error) => {
    if (!error) {
      // Emit event after successful archive
      req.app.get("io").emit("colleges_updated", { type: "archived", college_id });
      res.json({ Status: "College archived" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error archiving college" });
    }
  });
});

// Permanently delete college
router.delete("/delete/:college_id", (req, res) => {
  const { college_id } = req.params;
  mysqlConnection.query("DELETE FROM qams_college WHERE college_id = ?;", [college_id], (error) => {
    if (!error) {
      // Emit event after successful delete
      req.app.get("io").emit("colleges_updated", { type: "deleted", college_id });
      res.json({ Status: "College permanently deleted" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error permanently deleting college" });
    }
  });
});

//Recover college
router.put("/recover/:college_id", (req, res) => {
  const { college_id } = req.params;
  mysqlConnection.query("UPDATE qams_college SET archived = FALSE WHERE college_id = ?;", [college_id], (error) => {
    if (!error) {
      // Emit event after successful recover
      req.app.get("io").emit("colleges_updated", { type: "recovered", college_id });
      res.json({ Status: "College Recovered" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error recovering college" });
    }
  });
});

module.exports = router;
