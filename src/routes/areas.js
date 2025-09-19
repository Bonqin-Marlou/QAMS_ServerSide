const { Router } = require("express");
const router = Router();

const mysqlConnection = require("../database/database");

// Test route
router.get("/", (req, res) => {
  res.status(200).json("Server on 3000 and database is connected");
});

// Get all areas
router.get("/all", (req, res) =>
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.level AS level_abbrev, 
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod 
        FROM 
            qams_areas AS a 
        LEFT JOIN 
            qams_levels AS b ON a.lvl_id = b.level_id 
        WHERE 
            a.archived = FALSE;
            `,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching areas" });
      }
    }
  )
);

// Get archived areas with LEFT JOIN
router.get("/archived", (req, res) =>
  mysqlConnection.query(
    `
        SELECT 
            a.*, 
            b.level AS level_abbrev,
            DATE_FORMAT(a.date_created, '%Y-%m-%dT%H:%i:%s') AS date_created, 
            DATE_FORMAT(a.last_mod, '%Y-%m-%dT%H:%i:%s') AS last_mod 
        FROM 
            qams_areas AS a 
        LEFT JOIN 
            qams_levels AS b ON a.lvl_id = b.level_id 
        WHERE 
            a.archived = TRUE;`,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching archived areas" });
      }
    }
  )
);

// Get all unique areas
router.get("/unique", (req, res) =>
  mysqlConnection.query(`SELECT *, area FROM qams_areas WHERE archived = FALSE GROUP BY area;`, (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.error(error);
      res.status(500).json({ Status: "Error fetching areas" });
    }
  })
);

// Create areas based on existing levels without needing lvl_id
router.post("/create", (req, res) => {
  mysqlConnection.query("SELECT level_id FROM qams_levels;", (error, levels) => {
    if (error) {
      console.log(error);
      return res.status(500).json({ Status: "Error fetching levels" });
    }

    const areas = [];
    for (const level of levels) {
      for (let i = 1; i <= 10; i++) {
        areas.push([level.level_id, `Area ${i}`]);
      }
      areas.push([level.level_id, "Recommendation"]);
    }

    mysqlConnection.query("INSERT INTO qams_areas (lvl_id, area) VALUES ?;", [areas], (error) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error saving areas" });
      }

      // Emit event after successful bulk insert
      req.app.get("io").emit("areas_updated", { type: "bulk_created" });
      res.json({ Status: "Areas created successfully" });
    });
  });
});

// Create new area
router.post("/", (req, res) => {
  const { lvl_id, area } = req.body;

  mysqlConnection.query("INSERT INTO qams_areas (lvl_id, area ) VALUES (?, ?);", [lvl_id, area], (error, results) => {
    if (error) {
      console.log(error);
      return res.status(500).json({ Status: "Error saving area" });
    }

    mysqlConnection.query("SELECT c.level FROM qams_levels c WHERE c.level_id = ?;", [lvl_id], (error, result) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error fetching level" });
      }

      if (result.length === 0) {
        return res.status(404).json({ Status: "College not found" });
      }

      const level_abbrev = result[0].level;

      // Emit event after successful insert
      req.app.get("io").emit("areas_updated", { type: "created" });

      res.json({
        Status: "Level saved",
        CollegeAbbreviation: level_abbrev,
      });
    });
  });
});

// Update area
router.put("/:area_id", (req, res) => {
  const { area_id } = req.params;
  const { lvl_id, area } = req.body;

  mysqlConnection.query("UPDATE qams_areas SET lvl_id = ?, area = ? WHERE area_id = ?;", [lvl_id, area, area_id], (error) => {
    if (error) {
      console.log(error);
      return res.status(500).json({ Status: "Error updating area" });
    }

    mysqlConnection.query("SELECT c.level FROM qams_levels c WHERE c.level_id = ?;", [lvl_id], (error, result) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error fetching level" });
      }

      if (result.length === 0) {
        return res.status(404).json({ Status: "College not found" });
      }

      const level_abbrev = result[0].level;

      // Emit event after successful update
      req.app.get("io").emit("areas_updated", { type: "updated", area_id });

      res.json({
        Status: "Level Updated",
        CollegeAbbreviation: level_abbrev,
      });
    });
  });
});

// Archive area
router.delete("/archive/:area_id", (req, res) => {
  const { area_id } = req.params;
  mysqlConnection.query("UPDATE qams_areas SET archived = TRUE WHERE area_id = ?;", [area_id], (error) => {
    if (!error) {
      // Emit event after successful archive
      req.app.get("io").emit("areas_updated", { type: "archived", area_id });
      res.json({ Status: "Level archived" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error archiving area" });
    }
  });
});

// Permanently delete area
router.delete("/delete/:area_id", (req, res) => {
  const { area_id } = req.params;
  mysqlConnection.query("DELETE FROM qams_areas WHERE area_id = ?;", [area_id], (error) => {
    if (!error) {
      // Emit event after successful delete
      req.app.get("io").emit("areas_updated", { type: "deleted", area_id });
      res.json({ Status: "Level permanently deleted" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error permanently deleting area" });
    }
  });
});

//Recover area
router.put("/recover/:area_id", (req, res) => {
  const { area_id } = req.params;
  mysqlConnection.query("UPDATE qams_areas SET archived = FALSE WHERE area_id = ?;", [area_id], (error) => {
    if (!error) {
      // Emit event after successful recover
      req.app.get("io").emit("areas_updated", { type: "recovered", area_id });
      res.json({ Status: "Level Recovered" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error recovering area" });
    }
  });
});

module.exports = router;
