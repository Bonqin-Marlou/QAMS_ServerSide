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

// Get all offices
router.get("/all", (req, res) =>
  mysqlConnection.query(
    `SELECT *, DATE_FORMAT(date_created, '%Y-%m-%d') AS date_created, DATE_FORMAT(last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod FROM qams_offices WHERE archived = FALSE;`,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching offices" });
      }
    }
  )
);

// Get archived offices with LEFT JOIN
router.get("/archived", (req, res) =>
  mysqlConnection.query(
    `SELECT *, DATE_FORMAT(date_created, '%Y-%m-%d') AS date_created, DATE_FORMAT(last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod FROM qams_offices WHERE archived = TRUE;`,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching archived offices" });
      }
    }
  )
);

// Get office by ID
router.get("/:office_id", (req, res) => {
  const { office_id } = req.params;
  mysqlConnection.query(
    `SELECT *, DATE_FORMAT(date_created, '%Y-%m-%d') AS date_created, DATE_FORMAT(last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod FROM qams_offices WHERE office_id = ?;`,
    [office_id],
    (error, rows) => {
      if (!error) {
        res.json(rows.length > 0 ? rows[0] : { Status: "Office not found" });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching office" });
      }
    }
  );
});

// Create new office
router.post("/", (req, res) => {
  if (!req.body.office || !req.body.abbreviation) {
    return res.status(400).json({ Status: "Missing required fields" });
  }

  const { office, abbreviation } = req.body;

  mysqlConnection.query("INSERT INTO qams_offices (office, abbreviation) VALUES (?, ?);", [office, abbreviation], (error, results) => {
    if (error) {
      console.error("Error saving office:", error);
      return res.status(500).json({ Status: "Error saving office", Error: error.message });
    }

    const officeId = results.insertId;

    // Emit event after successful insert
    req.app.get("io").emit("offices_updated", { type: "created", office_id: officeId });

    res.json({
      Status: "Office saved successfully",
      office_id: officeId,
    });
  });
});

// Update office
router.put("/:office_id", (req, res) => {
  const { office_id } = req.params;
  const { office, abbreviation } = req.body;

  // Validate required fields
  if (!office || !abbreviation) {
    return res.status(400).json({ Status: "Missing required fields" });
  }

  // Update office info
  mysqlConnection.query("UPDATE qams_offices SET office = ?, abbreviation = ? WHERE office_id = ?;", [office, abbreviation, office_id], (error, result) => {
    if (error) {
      console.error("Error updating office:", error);
      return res.status(500).json({ Status: "Error updating office" });
    }

    if (result.affectedRows === 0) {
      return res.status(404).json({ Status: "Office not found" });
    }

    // Emit event after successful update
    req.app.get("io").emit("offices_updated", { type: "updated", office_id });

    res.json({ Status: "Office updated successfully" });
  });
});

// Archive office
router.delete("/archive/:office_id", (req, res) => {
  const { office_id } = req.params;
  mysqlConnection.query("UPDATE qams_offices SET archived = TRUE WHERE office_id = ?;", [office_id], (error, result) => {
    if (!error) {
      if (result.affectedRows === 0) {
        return res.status(404).json({ Status: "Office not found" });
      }
      // Emit event after successful archive
      req.app.get("io").emit("offices_updated", { type: "archived", office_id });
      res.json({ Status: "Office archived successfully" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error archiving office" });
    }
  });
});

// Permanently delete office
router.delete("/delete/:office_id", (req, res) => {
  const { office_id } = req.params;
  mysqlConnection.query("DELETE FROM qams_offices WHERE office_id = ?;", [office_id], (error, result) => {
    if (!error) {
      if (result.affectedRows === 0) {
        return res.status(404).json({ Status: "Office not found" });
      }
      // Emit event after successful delete
      req.app.get("io").emit("offices_updated", { type: "deleted", office_id });
      res.json({ Status: "Office permanently deleted" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error permanently deleting office" });
    }
  });
});

// Recover office
router.put("/recover/:office_id", (req, res) => {
  const { office_id } = req.params;
  mysqlConnection.query("UPDATE qams_offices SET archived = FALSE WHERE office_id = ?;", [office_id], (error, result) => {
    if (!error) {
      if (result.affectedRows === 0) {
        return res.status(404).json({ Status: "Office not found" });
      }
      // Emit event after successful recover
      req.app.get("io").emit("offices_updated", { type: "recovered", office_id });
      res.json({ Status: "Office recovered successfully" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error recovering office" });
    }
  });
});

module.exports = router;
