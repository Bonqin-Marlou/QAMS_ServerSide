const { Router } = require("express");
const router = Router();
const mysqlConnection = require("../database/database");
const fs = require("fs-extra");
const path = require("path");

const BASE_DIR = path.join(__dirname, "../data");

// Add this middleware to prevent caching for all announcement routes
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Middleware to check user access and set designation in request
const checkUserAccess = async (req, res, next) => {
  const { user_id } = req.params;

  try {
    const userAccess = await getUserAccessPaths(user_id);

    if (!userAccess) {
      return res.status(404).json({ status: "User not found" });
    }

    const { designation, access_path } = userAccess;

    // If access_path is TRUE or 1, grant access
    if (access_path === 1 || access_path === "TRUE") {
      req.accessDesignation = designation;
      return next();
    }

    // Check for exact name match between designation and entity names
    const matchedEntity = await checkNameMatch(designation);

    // If no match is found, set accessDesignation to null for the default query
    req.accessDesignation = matchedEntity || null;

    return next();
  } catch (error) {
    console.error("Error checking user access:", error);
    res.status(500).json({ status: "Error checking user access", error });
  }
};

// Helper function to fetch user designation and access
const getUserAccessPaths = async (user_id) => {
  const query = `SELECT designation, access_path FROM qams_users WHERE user_id = ?;`;
  return new Promise((resolve, reject) => {
    mysqlConnection.query(query, [user_id], (error, results) => {
      if (error) {
        reject("Error fetching user access data");
      } else {
        resolve(results[0]);
      }
    });
  });
};

// Helper function to split and normalize a designation
const splitDesignation = (designation) => {
  if (!designation) return [];
  // Split by common delimiters and trim spaces
  return designation.split(",").map((part) => part.trim().toLowerCase());
};

// Helper function to check if a user's designation matches any name field in the entities
const checkNameMatch = async (designation) => {
  const query = `
      SELECT 
          qams_college.abbreviation AS college_name, 
          qams_programs.abbreviation AS program_name,
          qams_levels.level AS level_name,
          qams_areas.area AS area_name,
          qams_subareas.subarea AS subarea_name
      FROM 
          qams_college
      LEFT JOIN 
          qams_programs ON qams_college.college_id = qams_programs.coll_id
      LEFT JOIN 
          qams_levels ON qams_programs.program_id = qams_levels.prog_id
      LEFT JOIN 
          qams_areas ON qams_levels.level_id = qams_areas.lvl_id
      LEFT JOIN 
          qams_subareas ON qams_areas.area_id = qams_subareas.areas_id
      WHERE 
          qams_college.archived = FALSE 
          AND qams_programs.archived = FALSE 
          AND qams_levels.archived = FALSE 
          AND qams_areas.archived = FALSE 
          AND qams_subareas.archived = FALSE;
    `;

  return new Promise((resolve, reject) => {
    mysqlConnection.query(query, (error, results) => {
      if (error) {
        reject("Error checking name match");
      } else {
        // Split and normalize the designation
        const designations = splitDesignation(designation);

        // Check each part of the designation one by one
        for (const part of designations) {
          // Check if any of the entity names match any part of the designation
          const matchedEntity = results.find((row) => {
            return Object.values(row).some((value) => value && value.toLowerCase().includes(part));
          });

          if (matchedEntity) {
            return resolve(part); // Return the matched designation part
          }
        }

        resolve(null); // No match found
      }
    });
  });
};

// Route to get colleges with access check
router.get("/user/:user_id/colleges", checkUserAccess, async (req, res) => {
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  const filterQuery = `
  SELECT 
    DISTINCT c.college_id, 
    c.abbreviation AS college_name
  FROM 
    qams_college c
  INNER JOIN 
    qams_programs p 
    ON c.college_id = p.coll_id
  INNER JOIN 
    qams_levels l 
    ON p.program_id = l.prog_id
  WHERE 
    c.archived = FALSE 
    AND c.abbreviation = ?
    AND (
        (p.status = 2 AND l.level = 'Level 1') OR
        (p.status = 3 AND l.level = 'Level 2') OR
        (p.status = 4 AND l.level = 'Level 3') OR
        (p.status = 5 AND l.level = 'Level 4')
    );`;

  const allQuery = `
  SELECT 
    DISTINCT c.college_id, 
    c.abbreviation AS college_name
  FROM 
    qams_college c
  INNER JOIN 
    qams_programs p 
    ON c.college_id = p.coll_id
  INNER JOIN 
    qams_levels l 
    ON p.program_id = l.prog_id
  WHERE 
    c.archived = FALSE 
    AND (
        (p.status = 2 AND l.level = 'Level 1') OR
        (p.status = 3 AND l.level = 'Level 2') OR
        (p.status = 4 AND l.level = 'Level 3') OR
        (p.status = 5 AND l.level = 'Level 4')
    );`;

  if (designationParts.length > 0) {
    let collegeMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [part], (error, filterResults) => {
          if (error) {
            reject(error);
          } else {
            collegeMatches = collegeMatches.concat(filterResults);
            resolve();
          }
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (collegeMatches.length === 0) {
          mysqlConnection.query(allQuery, (error, allResults) => {
            if (error) {
              console.error("Error fetching all colleges:", error);
              return res.status(500).json({ status: "Error fetching all colleges", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(collegeMatches.map((college) => college.college_id))).map((id) => collegeMatches.find((college) => college.college_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, (error, allResults) => {
      if (error) {
        console.error("Error fetching all colleges:", error);
        return res.status(500).json({ status: "Error fetching all colleges", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get programs by college ID with access check
router.get("/user/:user_id/colleges/:college_id/programs", checkUserAccess, (req, res) => {
  const { college_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  const filterQuery = `
  SELECT 
    p.program_id, 
    p.abbreviation AS program_name
  FROM 
    qams_programs p
  INNER JOIN 
    qams_college c 
    ON p.coll_id = c.college_id
  INNER JOIN 
    qams_levels l 
    ON p.program_id = l.prog_id
  WHERE 
    p.abbreviation = ?
    AND p.coll_id = ? 
    AND p.archived = FALSE
    AND (
        (p.status = 2 AND l.level = 'Level 1') OR
        (p.status = 3 AND l.level = 'Level 2') OR
        (p.status = 4 AND l.level = 'Level 3') OR
        (p.status = 5 AND l.level = 'Level 4')
    );`;
  const allQuery = `
  SELECT 
    p.program_id, 
    p.abbreviation AS program_name
  FROM 
    qams_programs p
  INNER JOIN 
    qams_college c 
    ON p.coll_id = c.college_id
  INNER JOIN 
    qams_levels l 
    ON p.program_id = l.prog_id
  WHERE 
    p.coll_id = ?
    AND p.archived = FALSE
    AND (
        (p.status = 2 AND l.level = 'Level 1') OR
        (p.status = 3 AND l.level = 'Level 2') OR
        (p.status = 4 AND l.level = 'Level 3') OR
        (p.status = 5 AND l.level = 'Level 4')
    );`;

  if (designationParts.length > 0) {
    let programMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [college_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          programMatches = programMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (programMatches.length === 0) {
          mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all programs:", error);
              return res.status(500).json({ status: "Error fetching all programs", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(programMatches.map((program) => program.program_id))).map((id) => programMatches.find((program) => program.program_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all programs:", error);
        return res.status(500).json({ status: "Error fetching all programs", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get levels by program ID with access check
router.get("/user/:user_id/programs/:program_id/levels", checkUserAccess, (req, res) => {
  const { program_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  const filterQuery = `
  SELECT l.level_id, 
    l.level AS level_name
FROM 
    qams_levels l
INNER JOIN 
    qams_programs p ON l.prog_id = p.program_id
WHERE 
    l.archived = FALSE
    AND (
        (p.status = 2 AND l.level = 'Level 1') OR
        (p.status = 3 AND l.level = 'Level 2') OR
        (p.status = 4 AND l.level = 'Level 3') OR
        (p.status = 5 AND l.level = 'Level 4')
    )
    AND p.program_id = ?`;

  const allQuery = `SELECT 
    l.level_id, 
    l.level AS level_name
FROM 
    qams_levels l
INNER JOIN 
    qams_programs p ON l.prog_id = p.program_id

    WHERE 
    l.archived = FALSE
    AND p.program_id = ?
    AND (
        (p.status = 2 AND l.level = 'Level 1') OR
        (p.status = 3 AND l.level = 'Level 2') OR
        (p.status = 4 AND l.level = 'Level 3') OR
        (p.status = 5 AND l.level = 'Level 4')
    )`;

  if (designationParts.length > 0) {
    let levelMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [program_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          levelMatches = levelMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (levelMatches.length === 0) {
          mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all levels:", error);
              return res.status(500).json({ status: "Error fetching all levels", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(levelMatches.map((level) => level.level_id))).map((id) => levelMatches.find((level) => level.level_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all levels:", error);
        return res.status(500).json({ status: "Error fetching all levels", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get areas by level ID with access check
router.get("/user/:user_id/levels/:level_id/areas", checkUserAccess, (req, res) => {
  const { level_id } = req.params;
  const { accessDesignation } = req;

  // Split accessDesignation into parts, and remove any leading/trailing spaces
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // SQL queries for filtered and all areas
  const filterQuery = `SELECT area_id, area AS area_name FROM qams_areas WHERE lvl_id = ? AND archived = FALSE AND area = ?`;
  const allQuery = `SELECT area_id, area AS area_name FROM qams_areas WHERE lvl_id = ? AND archived = FALSE`;

  // If designationParts exists, check each part in the filter query
  if (designationParts.length > 0) {
    // We'll iterate over the designation parts and check for each part
    let areaMatches = [];

    // Run filter queries for each part of the designation
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [level_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          areaMatches = areaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    // After checking all parts, return the result
    Promise.all(promises)
      .then(() => {
        // If no results for any of the parts, return all areas
        if (areaMatches.length === 0) {
          mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all areas:", error);
              return res.status(500).json({ status: "Error fetching all areas", error });
            }
            res.json(allResults);
          });
        } else {
          // Return the unique set of matched areas
          const uniqueMatches = Array.from(new Set(areaMatches.map((area) => area.area_id))).map((id) => areaMatches.find((area) => area.area_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    // If no designation, return all areas for the given level
    mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all areas:", error);
        return res.status(500).json({ status: "Error fetching all areas", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get subareas by area ID with access check
router.get("/user/:user_id/areas/:area_id/subareas", checkUserAccess, (req, res) => {
  const { area_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  const filterQuery = `SELECT subarea_id, subarea AS subarea_name FROM qams_subareas WHERE areas_id = ? AND archived = FALSE AND subarea = ?`;
  const allQuery = `SELECT subarea_id, subarea AS subarea_name FROM qams_subareas WHERE areas_id = ? AND archived = FALSE`;

  if (designationParts.length > 0) {
    let subareaMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [area_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          subareaMatches = subareaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (subareaMatches.length === 0) {
          mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all subareas:", error);
              return res.status(500).json({ status: "Error fetching all subareas", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(subareaMatches.map((subarea) => subarea.subarea_id))).map((id) => subareaMatches.find((subarea) => subarea.subarea_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all subareas:", error);
        return res.status(500).json({ status: "Error fetching all subareas", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get colleges with access check
router.get("/uploaddocu/user/:user_id/colleges", checkUserAccess, async (req, res) => {
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  const filterQuery = `
  SELECT DISTINCT 
    c.college_id, 
    c.abbreviation AS college_name
  FROM 
    qams_college c
  INNER JOIN 
    qams_programs p 
    ON c.college_id = p.coll_id
  INNER JOIN 
    qams_levels l 
    ON p.program_id = l.prog_id
  JOIN 
    qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
  WHERE 
    c.archived = FALSE 
    AND c.abbreviation = ?
    AND (
        (p.status = 2 AND l_prev.level = 'Level 1') OR
        (p.status = 3 AND l_prev.level = 'Level 2') OR
        (p.status = 4 AND l_prev.level = 'Level 3') OR
        (p.status = 5 AND l_prev.level = 'Level 4')
    );`;

  const allQuery = `
  SELECT DISTINCT 
    c.college_id, 
    c.abbreviation AS college_name
  FROM 
    qams_college c
  INNER JOIN 
    qams_programs p 
    ON c.college_id = p.coll_id
  INNER JOIN 
    qams_levels l 
    ON p.program_id = l.prog_id
  JOIN 
    qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
  WHERE 
    c.archived = FALSE 
    AND (
        (p.status = 2 AND l_prev.level = 'Level 1') OR
        (p.status = 3 AND l_prev.level = 'Level 2') OR
        (p.status = 4 AND l_prev.level = 'Level 3') OR
        (p.status = 5 AND l_prev.level = 'Level 4')
    );`;

  if (designationParts.length > 0) {
    let collegeMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [part], (error, filterResults) => {
          if (error) {
            reject(error);
          } else {
            collegeMatches = collegeMatches.concat(filterResults);
            resolve();
          }
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (collegeMatches.length === 0) {
          mysqlConnection.query(allQuery, (error, allResults) => {
            if (error) {
              console.error("Error fetching all colleges:", error);
              return res.status(500).json({ status: "Error fetching all colleges", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(collegeMatches.map((college) => college.college_id))).map((id) => collegeMatches.find((college) => college.college_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, (error, allResults) => {
      if (error) {
        console.error("Error fetching all colleges:", error);
        return res.status(500).json({ status: "Error fetching all colleges", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get programs by college ID with access check
router.get("/uploaddocu/user/:user_id/colleges/:college_id/programs", checkUserAccess, (req, res) => {
  const { college_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  const filterQuery = `
  SELECT DISTINCT
    p.program_id, 
    p.abbreviation AS program_name
  FROM 
    qams_programs p
  INNER JOIN 
    qams_college c 
    ON p.coll_id = c.college_id
  INNER JOIN 
    qams_levels l 
    ON p.program_id = l.prog_id
  JOIN 
    qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
  WHERE 
    p.abbreviation = ?
    AND p.coll_id = ? 
    AND p.archived = FALSE
    AND (
        (p.status = 2 AND l_prev.level = 'Level 1') OR
        (p.status = 3 AND l_prev.level = 'Level 2') OR
        (p.status = 4 AND l_prev.level = 'Level 3') OR
        (p.status = 5 AND l_prev.level = 'Level 4')
    );`;
  const allQuery = `
  SELECT DISTINCT
    p.program_id, 
    p.abbreviation AS program_name
  FROM 
    qams_programs p
  INNER JOIN 
    qams_college c 
    ON p.coll_id = c.college_id
  INNER JOIN 
    qams_levels l 
    ON p.program_id = l.prog_id
  JOIN 
    qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
  WHERE 
    p.coll_id = ?
    AND p.archived = FALSE
    AND (
        (p.status = 2 AND l_prev.level = 'Level 1') OR
        (p.status = 3 AND l_prev.level = 'Level 2') OR
        (p.status = 4 AND l_prev.level = 'Level 3') OR
        (p.status = 5 AND l_prev.level = 'Level 4')
    );`;

  if (designationParts.length > 0) {
    let programMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [college_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          programMatches = programMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (programMatches.length === 0) {
          mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all programs:", error);
              return res.status(500).json({ status: "Error fetching all programs", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(programMatches.map((program) => program.program_id))).map((id) => programMatches.find((program) => program.program_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all programs:", error);
        return res.status(500).json({ status: "Error fetching all programs", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get levels by program ID with access check
router.get("/uploaddocu/user/:user_id/programs/:program_id/levels", checkUserAccess, (req, res) => {
  const { program_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  const filterQuery = `
  SELECT DISTINCT
   l.level_id, 
    l.level AS level_name
FROM 
    qams_levels l
INNER JOIN 
    qams_programs p ON l.prog_id = p.program_id
JOIN 
    qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
WHERE 
    l.archived = FALSE
    AND (
        (p.status = 2 AND l_prev.level = 'Level 1') OR
        (p.status = 3 AND l_prev.level = 'Level 2') OR
        (p.status = 4 AND l_prev.level = 'Level 3') OR
        (p.status = 5 AND l_prev.level = 'Level 4')
    )
    AND p.program_id = ?`;

  const allQuery = `
  SELECT DISTINCT
    l.level_id, 
    l.level AS level_name
FROM 
    qams_levels l
INNER JOIN 
    qams_programs p ON l.prog_id = p.program_id
JOIN 
    qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id

    WHERE 
    l.archived = FALSE
    AND p.program_id = ?
    AND (
        (p.status = 2 AND l_prev.level = 'Level 1') OR
        (p.status = 3 AND l_prev.level = 'Level 2') OR
        (p.status = 4 AND l_prev.level = 'Level 3') OR
        (p.status = 5 AND l_prev.level = 'Level 4')
    )`;

  if (designationParts.length > 0) {
    let levelMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [program_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          levelMatches = levelMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (levelMatches.length === 0) {
          mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all levels:", error);
              return res.status(500).json({ status: "Error fetching all levels", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(levelMatches.map((level) => level.level_id))).map((id) => levelMatches.find((level) => level.level_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all levels:", error);
        return res.status(500).json({ status: "Error fetching all levels", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get areas by level ID with access check
router.get("/uploaddocu/user/:user_id/levels/:level_id/areas", checkUserAccess, (req, res) => {
  const { level_id } = req.params;
  const { accessDesignation } = req;

  // Split accessDesignation into parts, and remove any leading/trailing spaces
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // SQL queries for filtered and all areas
  const filterQuery = `SELECT area_id, area AS area_name FROM qams_areas WHERE lvl_id = ? AND archived = FALSE AND area = ?`;
  const allQuery = `SELECT area_id, area AS area_name FROM qams_areas WHERE lvl_id = ? AND archived = FALSE`;

  // If designationParts exists, check each part in the filter query
  if (designationParts.length > 0) {
    // We'll iterate over the designation parts and check for each part
    let areaMatches = [];

    // Run filter queries for each part of the designation
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [level_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          areaMatches = areaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    // After checking all parts, return the result
    Promise.all(promises)
      .then(() => {
        // If no results for any of the parts, return all areas
        if (areaMatches.length === 0) {
          mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all areas:", error);
              return res.status(500).json({ status: "Error fetching all areas", error });
            }
            res.json(allResults);
          });
        } else {
          // Return the unique set of matched areas
          const uniqueMatches = Array.from(new Set(areaMatches.map((area) => area.area_id))).map((id) => areaMatches.find((area) => area.area_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    // If no designation, return all areas for the given level
    mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all areas:", error);
        return res.status(500).json({ status: "Error fetching all areas", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get subareas by area ID with access check
router.get("/uploaddocu/user/:user_id/areas/:area_id/subareas", checkUserAccess, (req, res) => {
  const { area_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  const filterQuery = `SELECT subarea_id, subarea AS subarea_name FROM qams_subareas WHERE areas_id = ? AND archived = FALSE AND subarea = ?`;
  const allQuery = `SELECT subarea_id, subarea AS subarea_name FROM qams_subareas WHERE areas_id = ? AND archived = FALSE`;

  if (designationParts.length > 0) {
    let subareaMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [area_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          subareaMatches = subareaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (subareaMatches.length === 0) {
          mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all subareas:", error);
              return res.status(500).json({ status: "Error fetching all subareas", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(subareaMatches.map((subarea) => subarea.subarea_id))).map((id) => subareaMatches.find((subarea) => subarea.subarea_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all subareas:", error);
        return res.status(500).json({ status: "Error fetching all subareas", error });
      }
      res.json(allResults);
    });
  }
});

router.get("/accred/user/:user_id/colleges", checkUserAccess, async (req, res) => {
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter colleges based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          c.college_id, 
          c.abbreviation AS college_name 
      FROM 
          qams_college AS c
      JOIN 
          qams_programs AS p ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE 
          c.archived = FALSE
          AND f.archived = FALSE
          AND c.abbreviation = ?
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          )
      ORDER BY 
          c.college_id;
  `;

  // Query to get all colleges
  const allQuery = `
      SELECT DISTINCT 
          c.college_id, 
          c.abbreviation AS college_name 
      FROM 
          qams_college AS c
      JOIN 
          qams_programs AS p ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE 
          c.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          )
      ORDER BY 
          c.college_id;
  `;

  if (designationParts.length > 0) {
    let collegeMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          collegeMatches = collegeMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (collegeMatches.length === 0) {
          mysqlConnection.query(allQuery, (error, allResults) => {
            if (error) {
              console.error("Error fetching all colleges:", error);
              return res.status(500).json({ status: "Error fetching all colleges", error });
            }
            res.json(allResults);
          });
        } else {
          // Remove duplicates based on college_id
          const uniqueMatches = Array.from(new Set(collegeMatches.map((college) => college.college_id))).map((id) => collegeMatches.find((college) => college.college_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, (error, allResults) => {
      if (error) {
        console.error("Error fetching all colleges:", error);
        return res.status(500).json({ status: "Error fetching all colleges", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get programs by college ID with access check
router.get("/accred/user/:user_id/colleges/:college_id/programs", checkUserAccess, (req, res) => {
  const { college_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter programs based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          p.program_id,
          p.abbreviation AS program_name
      FROM 
          qams_programs AS p
      JOIN
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          p.coll_id = ?
          AND p.abbreviation = ?
          AND p.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          );
  `;

  // Query to get all programs
  const allQuery = `
      SELECT DISTINCT 
          p.program_id,
          p.abbreviation AS program_name
      FROM 
          qams_programs AS p
      JOIN
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          p.coll_id = ?
          AND p.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          );
  `;

  if (designationParts.length > 0) {
    let programMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [college_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          programMatches = programMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (programMatches.length === 0) {
          mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all programs:", error);
              return res.status(500).json({ status: "Error fetching all programs", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(programMatches.map((program) => program.program_id))).map((id) => programMatches.find((program) => program.program_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all programs:", error);
        return res.status(500).json({ status: "Error fetching all programs", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get levels by program ID with access check
router.get("/accred/user/:user_id/programs/:program_id/levels", checkUserAccess, (req, res) => {
  const { program_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter levels based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          l.level_id, 
          l.level AS level_name
      FROM 
          qams_levels AS l
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s. areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          l.prog_id = ?
          AND l.level = ?
          AND l.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          );`;

  // Query to get all levels
  const allQuery = `
      SELECT DISTINCT 
          l.level_id, 
          l.level AS level_name
      FROM 
          qams_levels AS l
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          l.prog_id = ?
          AND l.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          );
  `;

  if (designationParts.length > 0) {
    let levelMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [program_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          levelMatches = levelMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (levelMatches.length === 0) {
          mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all levels:", error);
              return res.status(500).json({ status: "Error fetching all levels", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(levelMatches.map((level) => level.level_id))).map((id) => levelMatches.find((level) => level.level_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all levels:", error);
        return res.status(500).json({ status: "Error fetching all levels", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get areas by level ID with access check
router.get("/accred/user/:user_id/levels/:level_id/areas", checkUserAccess, (req, res) => {
  const { level_id } = req.params;
  const { accessDesignation } = req;

  // Split accessDesignation into parts, and remove any leading/trailing spaces
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter areas based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          a.area_id,
          a.area AS area_name
      FROM 
          qams_areas AS a
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          a.lvl_id = ?
          AND a.area = ?
          AND f.archived = FALSE
          AND a.archived = FALSE;
  `;

  // Query to get all areas
  const allQuery = `
      SELECT DISTINCT 
          a.area_id,
          a.area AS area_name
      FROM 
          qams_areas AS a
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          a.lvl_id = ?
          AND f.archived = FALSE
          AND a.archived = FALSE;
  `;

  // If designationParts exists, check each part in the filter query
  if (designationParts.length > 0) {
    // We'll iterate over the designation parts and check for each part
    let areaMatches = [];

    // Run filter queries for each part of the designation
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [level_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          areaMatches = areaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    // After checking all parts, return the result
    Promise.all(promises)
      .then(() => {
        // If no results for any of the parts, return all areas
        if (areaMatches.length === 0) {
          mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all areas:", error);
              return res.status(500).json({ status: "Error fetching all areas", error });
            }
            res.json(allResults);
          });
        } else {
          // Return the unique set of matched areas
          const uniqueMatches = Array.from(new Set(areaMatches.map((area) => area.area_id))).map((id) => areaMatches.find((area) => area.area_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    // If no designation, return all areas for the given level
    mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all areas:", error);
        return res.status(500).json({ status: "Error fetching all areas", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get subareas by area ID with access check
router.get("/accred/user/:user_id/areas/:area_id/subareas", checkUserAccess, (req, res) => {
  const { area_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter subareas based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          s.subarea_id,
          s.subarea AS subarea_name
      FROM 
          qams_subareas AS s
      JOIN 
          qams_areas AS a ON a.area_id = s.areas_id
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          s.areas_id = ?
          AND s.subarea = ?
          AND f.archived = FALSE
          AND a.archived = FALSE;
  `;

  // Query to get all subareas
  const allQuery = `
      SELECT DISTINCT 
          s.subarea_id,
          s.subarea AS subarea_name
      FROM 
          qams_subareas AS s
      JOIN 
          qams_areas AS a ON a.area_id = s.areas_id
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          s.areas_id = ?
          AND f.archived = FALSE
          AND a.archived = FALSE;
  `;

  if (designationParts.length > 0) {
    let subareaMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [area_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          subareaMatches = subareaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (subareaMatches.length === 0) {
          mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all subareas:", error);
              return res.status(500).json({ status: "Error fetching all subareas", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(subareaMatches.map((subarea) => subarea.subarea_id))).map((id) => subareaMatches.find((subarea) => subarea.subarea_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all subareas:", error);
        return res.status(500).json({ status: "Error fetching all subareas", error });
      }
      res.json(allResults);
    });
  }
});

router.get("/docu/user/:user_id/colleges", checkUserAccess, async (req, res) => {
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter colleges based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          c.college_id, 
          c.abbreviation AS college_name 
      FROM 
          qams_college AS c
          
      JOIN 
          qams_programs AS p ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      JOIN 
          qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
      WHERE 
          c.archived = FALSE
          AND f.archived = FALSE
          AND c.abbreviation = ?
          AND (
              (p.status = 2 AND l_prev.level = 'Level 1') OR
              (p.status = 3 AND l_prev.level = 'Level 2') OR
              (p.status = 4 AND l_prev.level = 'Level 3') OR
              (p.status = 5 AND l_prev.level = 'Level 4')
          )
      ORDER BY 
          c.college_id;
  `;

  // Query to get all colleges
  const allQuery = `
      SELECT DISTINCT 
          c.college_id, 
          c.abbreviation AS college_name 
      FROM 
          qams_college AS c
      JOIN 
          qams_programs AS p ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      JOIN 
          qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
      WHERE 
          c.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l_prev.level = 'Level 1') OR
              (p.status = 3 AND l_prev.level = 'Level 2') OR
              (p.status = 4 AND l_prev.level = 'Level 3') OR
              (p.status = 5 AND l_prev.level = 'Level 4')
          )
      ORDER BY 
          c.college_id;
  `;

  if (designationParts.length > 0) {
    let collegeMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          collegeMatches = collegeMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (collegeMatches.length === 0) {
          mysqlConnection.query(allQuery, (error, allResults) => {
            if (error) {
              console.error("Error fetching all colleges:", error);
              return res.status(500).json({ status: "Error fetching all colleges", error });
            }
            res.json(allResults);
          });
        } else {
          // Remove duplicates based on college_id
          const uniqueMatches = Array.from(new Set(collegeMatches.map((college) => college.college_id))).map((id) => collegeMatches.find((college) => college.college_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, (error, allResults) => {
      if (error) {
        console.error("Error fetching all colleges:", error);
        return res.status(500).json({ status: "Error fetching all colleges", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get programs by college ID with access check
router.get("/docu/user/:user_id/colleges/:college_id/programs", checkUserAccess, (req, res) => {
  const { college_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter programs based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          p.program_id,
          p.abbreviation AS program_name
      FROM 
          qams_programs AS p
      JOIN
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      JOIN 
          qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
      WHERE
          p.coll_id = ?
          AND p.abbreviation = ?
          AND p.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l_prev.level = 'Level 1') OR
              (p.status = 3 AND l_prev.level = 'Level 2') OR
              (p.status = 4 AND l_prev.level = 'Level 3') OR
              (p.status = 5 AND l_prev.level = 'Level 4')
          );
  `;

  // Query to get all programs
  const allQuery = `
      SELECT DISTINCT 
          p.program_id,
          p.abbreviation AS program_name
      FROM 
          qams_programs AS p
      JOIN
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      JOIN 
          qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
      WHERE
          p.coll_id = ?
          AND p.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l_prev.level = 'Level 1') OR
              (p.status = 3 AND l_prev.level = 'Level 2') OR
              (p.status = 4 AND l_prev.level = 'Level 3') OR
              (p.status = 5 AND l_prev.level = 'Level 4')
          );
  `;

  if (designationParts.length > 0) {
    let programMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [college_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          programMatches = programMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (programMatches.length === 0) {
          mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all programs:", error);
              return res.status(500).json({ status: "Error fetching all programs", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(programMatches.map((program) => program.program_id))).map((id) => programMatches.find((program) => program.program_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all programs:", error);
        return res.status(500).json({ status: "Error fetching all programs", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get levels by program ID with access check
router.get("/docu/user/:user_id/programs/:program_id/levels", checkUserAccess, (req, res) => {
  const { program_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter levels based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          l.level_id, 
          l.level AS level_name
      FROM 
          qams_levels AS l
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s. areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      JOIN 
          qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
      WHERE
          l.prog_id = ?
          AND l.level = ?
          AND l.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l_prev.level = 'Level 1') OR
              (p.status = 3 AND l_prev.level = 'Level 2') OR
              (p.status = 4 AND l_prev.level = 'Level 3') OR
              (p.status = 5 AND l_prev.level = 'Level 4')
          );`;

  // Query to get all levels
  const allQuery = `
      SELECT DISTINCT 
          l.level_id, 
          l.level AS level_name
      FROM 
          qams_levels AS l
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      JOIN 
          qams_levels AS l_prev ON l_prev.level_id > l.level_id AND l_prev.prog_id = l.prog_id
      WHERE
          l.prog_id = ?
          AND l.archived = FALSE
          AND f.archived = FALSE
          AND (
              (p.status = 2 AND l_prev.level = 'Level 1') OR
              (p.status = 3 AND l_prev.level = 'Level 2') OR
              (p.status = 4 AND l_prev.level = 'Level 3') OR
              (p.status = 5 AND l_prev.level = 'Level 4')
          );
  `;

  if (designationParts.length > 0) {
    let levelMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [program_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          levelMatches = levelMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (levelMatches.length === 0) {
          mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all levels:", error);
              return res.status(500).json({ status: "Error fetching all levels", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(levelMatches.map((level) => level.level_id))).map((id) => levelMatches.find((level) => level.level_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all levels:", error);
        return res.status(500).json({ status: "Error fetching all levels", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get areas by level ID with access check
router.get("/docu/user/:user_id/levels/:level_id/areas", checkUserAccess, (req, res) => {
  const { level_id } = req.params;
  const { accessDesignation } = req;

  // Split accessDesignation into parts, and remove any leading/trailing spaces
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter areas based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          a.area_id,
          a.area AS area_name
      FROM 
          qams_areas AS a
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          a.lvl_id = ?
          AND a.area = ?
          AND f.archived = FALSE
          AND a.archived = FALSE;
  `;

  // Query to get all areas
  const allQuery = `
      SELECT DISTINCT 
          a.area_id,
          a.area AS area_name
      FROM 
          qams_areas AS a
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          a.lvl_id = ?
          AND f.archived = FALSE
          AND a.archived = FALSE;
  `;

  // If designationParts exists, check each part in the filter query
  if (designationParts.length > 0) {
    // We'll iterate over the designation parts and check for each part
    let areaMatches = [];

    // Run filter queries for each part of the designation
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [level_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          areaMatches = areaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    // After checking all parts, return the result
    Promise.all(promises)
      .then(() => {
        // If no results for any of the parts, return all areas
        if (areaMatches.length === 0) {
          mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all areas:", error);
              return res.status(500).json({ status: "Error fetching all areas", error });
            }
            res.json(allResults);
          });
        } else {
          // Return the unique set of matched areas
          const uniqueMatches = Array.from(new Set(areaMatches.map((area) => area.area_id))).map((id) => areaMatches.find((area) => area.area_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    // If no designation, return all areas for the given level
    mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all areas:", error);
        return res.status(500).json({ status: "Error fetching all areas", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get subareas by area ID with access check
router.get("/docu/user/:user_id/areas/:area_id/subareas", checkUserAccess, (req, res) => {
  const { area_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter subareas based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          s.subarea_id,
          s.subarea AS subarea_name
      FROM 
          qams_subareas AS s
      JOIN 
          qams_areas AS a ON a.area_id = s.areas_id
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          s.areas_id = ?
          AND s.subarea = ?
          AND f.archived = FALSE
          AND a.archived = FALSE;
  `;

  // Query to get all subareas
  const allQuery = `
      SELECT DISTINCT 
          s.subarea_id,
          s.subarea AS subarea_name
      FROM 
          qams_subareas AS s
      JOIN 
          qams_areas AS a ON a.area_id = s.areas_id
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          s.areas_id = ?
          AND f.archived = FALSE
          AND a.archived = FALSE;
  `;

  if (designationParts.length > 0) {
    let subareaMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [area_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          subareaMatches = subareaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (subareaMatches.length === 0) {
          mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all subareas:", error);
              return res.status(500).json({ status: "Error fetching all subareas", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(subareaMatches.map((subarea) => subarea.subarea_id))).map((id) => subareaMatches.find((subarea) => subarea.subarea_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all subareas:", error);
        return res.status(500).json({ status: "Error fetching all subareas", error });
      }
      res.json(allResults);
    });
  }
});

router.get("/archaccred/user/:user_id/colleges", checkUserAccess, async (req, res) => {
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter colleges based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          c.college_id, 
          c.abbreviation AS college_name 
      FROM 
          qams_college AS c
      JOIN 
          qams_programs AS p ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE 
          c.archived = FALSE
          AND f.archived = TRUE
          AND c.abbreviation = ?
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          )
      ORDER BY 
          c.college_id;
  `;

  // Query to get all colleges
  const allQuery = `
      SELECT DISTINCT 
          c.college_id, 
          c.abbreviation AS college_name 
      FROM 
          qams_college AS c
      JOIN 
          qams_programs AS p ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE 
          c.archived = FALSE
          AND f.archived = TRUE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          )
      ORDER BY 
          c.college_id;
  `;

  if (designationParts.length > 0) {
    let collegeMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          collegeMatches = collegeMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (collegeMatches.length === 0) {
          mysqlConnection.query(allQuery, (error, allResults) => {
            if (error) {
              console.error("Error fetching all colleges:", error);
              return res.status(500).json({ status: "Error fetching all colleges", error });
            }
            res.json(allResults);
          });
        } else {
          // Remove duplicates based on college_id
          const uniqueMatches = Array.from(new Set(collegeMatches.map((college) => college.college_id))).map((id) => collegeMatches.find((college) => college.college_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, (error, allResults) => {
      if (error) {
        console.error("Error fetching all colleges:", error);
        return res.status(500).json({ status: "Error fetching all colleges", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get programs by college ID with access check
router.get("/archaccred/user/:user_id/colleges/:college_id/programs", checkUserAccess, (req, res) => {
  const { college_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter programs based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          p.program_id,
          p.abbreviation AS program_name
      FROM 
          qams_programs AS p
      JOIN
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          p.coll_id = ?
          AND p.abbreviation = ?
          AND p.archived = FALSE
          AND f.archived = TRUE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          );
  `;

  // Query to get all programs
  const allQuery = `
      SELECT DISTINCT 
          p.program_id,
          p.abbreviation AS program_name
      FROM 
          qams_programs AS p
      JOIN
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_levels AS l ON p.program_id = l.prog_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          p.coll_id = ?
          AND p.archived = FALSE
          AND f.archived = TRUE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          );
  `;

  if (designationParts.length > 0) {
    let programMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [college_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          programMatches = programMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (programMatches.length === 0) {
          mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all programs:", error);
              return res.status(500).json({ status: "Error fetching all programs", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(programMatches.map((program) => program.program_id))).map((id) => programMatches.find((program) => program.program_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [college_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all programs:", error);
        return res.status(500).json({ status: "Error fetching all programs", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get levels by program ID with access check
router.get("/archaccred/user/:user_id/programs/:program_id/levels", checkUserAccess, (req, res) => {
  const { program_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter levels based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          l.level_id, 
          l.level AS level_name
      FROM 
          qams_levels AS l
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s. areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          l.prog_id = ?
          AND l.level = ?
          AND l.archived = FALSE
          AND f.archived = TRUE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          );`;

  // Query to get all levels
  const allQuery = `
      SELECT DISTINCT 
          l.level_id, 
          l.level AS level_name
      FROM 
          qams_levels AS l
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_areas AS a ON l.level_id = a.lvl_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          l.prog_id = ?
          AND l.archived = FALSE
          AND f.archived = TRUE
          AND (
              (p.status = 2 AND l.level = 'Level 1') OR
              (p.status = 3 AND l.level = 'Level 2') OR
              (p.status = 4 AND l.level = 'Level 3') OR
              (p.status = 5 AND l.level = 'Level 4')
          );
  `;

  if (designationParts.length > 0) {
    let levelMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [program_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          levelMatches = levelMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (levelMatches.length === 0) {
          mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all levels:", error);
              return res.status(500).json({ status: "Error fetching all levels", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(levelMatches.map((level) => level.level_id))).map((id) => levelMatches.find((level) => level.level_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [program_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all levels:", error);
        return res.status(500).json({ status: "Error fetching all levels", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get areas by level ID with access check
router.get("/archaccred/user/:user_id/levels/:level_id/areas", checkUserAccess, (req, res) => {
  const { level_id } = req.params;
  const { accessDesignation } = req;

  // Split accessDesignation into parts, and remove any leading/trailing spaces
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter areas based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          a.area_id,
          a.area AS area_name
      FROM 
          qams_areas AS a
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          a.lvl_id = ?
          AND a.area = ?
          AND f.archived = TRUE
          AND a.archived = FALSE;
  `;

  // Query to get all areas
  const allQuery = `
      SELECT DISTINCT 
          a.area_id,
          a.area AS area_name
      FROM 
          qams_areas AS a
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_subareas AS s ON a.area_id = s.areas_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          a.lvl_id = ?
          AND f.archived = TRUE
          AND a.archived = FALSE;
  `;

  // If designationParts exists, check each part in the filter query
  if (designationParts.length > 0) {
    // We'll iterate over the designation parts and check for each part
    let areaMatches = [];

    // Run filter queries for each part of the designation
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [level_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          areaMatches = areaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    // After checking all parts, return the result
    Promise.all(promises)
      .then(() => {
        // If no results for any of the parts, return all areas
        if (areaMatches.length === 0) {
          mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all areas:", error);
              return res.status(500).json({ status: "Error fetching all areas", error });
            }
            res.json(allResults);
          });
        } else {
          // Return the unique set of matched areas
          const uniqueMatches = Array.from(new Set(areaMatches.map((area) => area.area_id))).map((id) => areaMatches.find((area) => area.area_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    // If no designation, return all areas for the given level
    mysqlConnection.query(allQuery, [level_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all areas:", error);
        return res.status(500).json({ status: "Error fetching all areas", error });
      }
      res.json(allResults);
    });
  }
});

// Route to get subareas by area ID with access check
router.get("/archaccred/user/:user_id/areas/:area_id/subareas", checkUserAccess, (req, res) => {
  const { area_id } = req.params;
  const { accessDesignation } = req;
  const designationParts = accessDesignation ? splitDesignation(accessDesignation) : [];

  // Query to filter subareas based on filepath
  const filterQuery = `
      SELECT DISTINCT 
          s.subarea_id,
          s.subarea AS subarea_name
      FROM 
          qams_subareas AS s
      JOIN 
          qams_areas AS a ON a.area_id = s.areas_id
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          s.areas_id = ?
          AND s.subarea = ?
          AND f.archived = TRUE
          AND a.archived = FALSE;
  `;

  // Query to get all subareas
  const allQuery = `
      SELECT DISTINCT 
          s.subarea_id,
          s.subarea AS subarea_name
      FROM 
          qams_subareas AS s
      JOIN 
          qams_areas AS a ON a.area_id = s.areas_id
      JOIN 
          qams_levels AS l ON l.level_id = a.lvl_id
      JOIN 
          qams_programs AS p ON p.program_id = l.prog_id
      JOIN 
          qams_college AS c ON c.college_id = p.coll_id
      JOIN 
          qams_files AS f 
          ON f.filepath LIKE CONCAT('%', c.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', p.abbreviation, '%')
          AND f.filepath LIKE CONCAT('%', l.level, '%')
          AND f.filepath REGEXP CONCAT('[[:<:]]', a.area, '[[:>:]]')
          AND f.filepath LIKE CONCAT('%', s.subarea, '%')
      WHERE
          s.areas_id = ?
          AND f.archived = TRUE
          AND a.archived = FALSE;
  `;

  if (designationParts.length > 0) {
    let subareaMatches = [];
    const promises = designationParts.map((part) => {
      return new Promise((resolve, reject) => {
        mysqlConnection.query(filterQuery, [area_id, part], (error, filterResults) => {
          if (error) {
            reject(error);
          }
          subareaMatches = subareaMatches.concat(filterResults);
          resolve();
        });
      });
    });

    Promise.all(promises)
      .then(() => {
        if (subareaMatches.length === 0) {
          mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
            if (error) {
              console.error("Error fetching all subareas:", error);
              return res.status(500).json({ status: "Error fetching all subareas", error });
            }
            res.json(allResults);
          });
        } else {
          const uniqueMatches = Array.from(new Set(subareaMatches.map((subarea) => subarea.subarea_id))).map((id) => subareaMatches.find((subarea) => subarea.subarea_id === id));
          res.json(uniqueMatches);
        }
      })
      .catch((error) => {
        console.error("Error checking designation parts:", error);
        res.status(500).json({ status: "Error checking designation parts", error });
      });
  } else {
    mysqlConnection.query(allQuery, [area_id], (error, allResults) => {
      if (error) {
        console.error("Error fetching all subareas:", error);
        return res.status(500).json({ status: "Error fetching all subareas", error });
      }
      res.json(allResults);
    });
  }
});

// Function to create directories based on nested data
const createFolder = async (folderPath) => {
  try {
    await fs.ensureDir(folderPath);
    console.log(`Directory created: ${folderPath}`);
  } catch (error) {
    console.error("Error creating directory:", error);
  }
};

const createNestedFolders = async (results) => {
  for (const row of results) {
    const collegePath = path.join(BASE_DIR, row.college_name);
    await createFolder(collegePath);

    if (row.program_name) {
      const programPath = path.join(collegePath, row.program_name);
      await createFolder(programPath);

      if (row.level_name) {
        const levelPath = path.join(programPath, row.level_name);
        await createFolder(levelPath);

        if (row.area_name) {
          const areaPath = path.join(levelPath, row.area_name);
          await createFolder(areaPath);

          if (row.subarea_name) {
            const subareaPath = path.join(areaPath, row.subarea_name);
            await createFolder(subareaPath);
          }
        }
      }
    }
  }
};

// Route to create all folder paths
router.post("/all", async (req, res) => {
  const query = `SELECT 
            qams_college.college_id, qams_college.abbreviation AS college_name,
            qams_programs.program_id, qams_programs.abbreviation AS program_name,
            qams_levels.level_id, qams_levels.level AS level_name,
            qams_areas.area_id, qams_areas.area AS area_name,
            qams_subareas.subarea_id, qams_subareas.subarea AS subarea_name
        FROM 
            qams_college
        LEFT JOIN 
            qams_programs ON qams_college.college_id = qams_programs.coll_id
        LEFT JOIN 
            qams_levels ON qams_programs.program_id = qams_levels.prog_id
        LEFT JOIN 
            qams_areas ON qams_levels.level_id = qams_areas.lvl_id
        LEFT JOIN 
            qams_subareas ON qams_areas.area_id = qams_subareas.areas_id
        WHERE 
            qams_college.archived = FALSE`;

  mysqlConnection.query(query, async (error, results) => {
    if (error) {
      console.error("Error fetching data for folder creation:", error);
      return res.status(500).json({ status: "Error fetching data for folder creation", error });
    }

    // Create directories based on the nested data
    await createNestedFolders(results);
    res.json({ status: "Folders created successfully", data: results });
  });
});

module.exports = router;
