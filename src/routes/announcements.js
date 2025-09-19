const { Router } = require("express");
const router = Router();

const mysqlConnection = require("../database/database");
const { authenticateToken } = require("../utils/authMiddleware");

// Add this middleware to prevent caching for all announcement routes
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Test route
router.get("/", (req, res) => {
  res.status(200).json("Server running on 3000 and database is connected");
});

// Get announcements visible to a user based on their user type
router.get("/sent/:usertype_id/:user_id", authenticateToken, (req, res) => {
  const { usertype_id, user_id } = req.params;

  // Query to find announcements for the user's usertype
  mysqlConnection.query(
    `
    SELECT DISTINCT 
        a.*,
        DATE_FORMAT(a.announced_at, '%Y-%m-%dT%H:%i:%s') AS announced_at
    FROM 
        qams_announcements AS a
    JOIN 
        qams_users AS u ON FIND_IN_SET(u.user_type, a.usertype_id)
    LEFT JOIN
        qams_seen_announcements AS sa ON a.ann_id = sa.ann_id AND sa.user_id = ?
    WHERE 
        a.usertype_id LIKE ?
    AND 
        (a.expires_at > NOW() OR a.expires_at IS NULL)
    AND 
        sa.ann_id IS NULL;`,
    [user_id, `%${usertype_id}%`],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching announcements" });
      }
    }
  );
});

router.get("/all", authenticateToken, (req, res) => {
  mysqlConnection.query(
    `
    SELECT 
        a.*,
        DATE_FORMAT(a.announced_at, '%Y-%m-%dT%H:%i:%s') AS announced_at
    FROM 
        qams_announcements AS a
    WHERE 
        a.expires_at > NOW() OR a.expires_at IS NULL
    ORDER BY 
        a.announced_at DESC;
    `,
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.error(error);
        res.status(500).json({ Status: "Error fetching announcements" });
      }
    }
  );
});

// Get announcements visible to a user based on their user type
router.get("/countsent/:usertype_id/:user_id", authenticateToken, (req, res) => {
  const { usertype_id, user_id } = req.params;

  // Query to find announcements for the user's usertype
  mysqlConnection.query(
    `
    SELECT DISTINCT 
        COUNT(DISTINCT a.ann_id) AS count
    FROM 
        qams_announcements AS a
    JOIN 
        qams_users AS u ON FIND_IN_SET(u.user_type, a.usertype_id)
    LEFT JOIN
        qams_seen_announcements AS sa ON a.ann_id = sa.ann_id AND sa.user_id = ?
    WHERE 
        a.usertype_id LIKE ?
    AND 
        (a.expires_at > NOW() OR a.expires_at IS NULL)
    AND 
        sa.ann_id IS NULL;`,
    [user_id, `%${usertype_id}%`],
    (error, rows) => {
      if (!error) {
        res.json({ count: rows[0].count });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching announcements" });
      }
    }
  );
});

// set to seen
router.post("/seen/:user_id/:ann_id", authenticateToken, (req, res) => {
  const { user_id, ann_id } = req.params;

  mysqlConnection.query(
    `
    INSERT INTO qams_seen_announcements (user_id, ann_id)
    VALUES (?, ?)
    ON DUPLICATE KEY UPDATE seen_at = CURRENT_TIMESTAMP;`,
    [user_id, ann_id],
    (error) => {
      if (!error) {
        res.json({ Status: "Announcement marked as seen" });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error marking announcement as seen" });
      }
    }
  );
});

// Get a specific announcement by ann_id
router.get("/:ann_id", authenticateToken, (req, res) => {
  const { ann_id } = req.params;

  mysqlConnection.query(
    `
    SELECT 
        *, 
        DATE_FORMAT(announced_at, '%Y-%m-%dT%H:%i:%s') AS announced_at,
        DATE_FORMAT(expires_at, '%Y-%m-%dT%H:%i:%s') AS expires_at
    FROM 
        qams_announcements
    WHERE 
        ann_id = ?;`,
    [ann_id],
    (error, rows) => {
      if (!error) {
        if (rows.length > 0) {
          res.json(rows[0]);
        } else {
          res.status(404).json({ Status: "Announcement not found" });
        }
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching the announcement count" });
      }
    }
  );
});

// Create new announcement (visible to a specific or all user types)
router.post("/", authenticateToken, (req, res) => {
  const { title, context, usertype_id } = req.body;

  mysqlConnection.query(
    `
        INSERT INTO qams_announcements (title, context, usertype_id, expires_at)
        VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 7 DAY));`,
    [title, context, usertype_id],
    (error, results) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error saving announcement" });
      }
      // Emit event after successful insert
      req.app.get("io").emit("announcements_updated", { type: "created" });
      res.json({ Status: "Announcement created with a 7-day expiry" });
    }
  );
});

// Update announcement
router.put("/:ann_id", authenticateToken, (req, res) => {
  const { ann_id } = req.params;
  const { title, context, usertype_id } = req.body;

  mysqlConnection.query(
    `
        UPDATE qams_announcements 
        SET title = ?, context = ?, usertype_id = ? 
        WHERE ann_id = ?;`,
    [title, context, usertype_id, ann_id],
    (error) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error updating announcement" });
      }
      // Emit event after successful update
      req.app.get("io").emit("announcements_updated", { type: "updated", ann_id });
      res.json({ Status: "Announcement updated" });
    }
  );
});

// Delete announcement
router.delete("/delete/:ann_id", authenticateToken, (req, res) => {
  const { ann_id } = req.params;

  mysqlConnection.query(
    `
        DELETE FROM qams_announcements 
        WHERE ann_id = ?;`,
    [ann_id],
    (error) => {
      if (!error) {
        // Emit event after successful delete
        req.app.get("io").emit("announcements_updated", { type: "deleted", ann_id });
        res.json({ Status: "Announcement deleted" });
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error deleting announcement" });
      }
    }
  );
});

module.exports = router;
