const mysqlConnection = require("../database/database");
const { Router } = require("express");
const { sendMail } = require("../utils/sendMail");
const bcrypt = require("bcrypt");
const { authenticateToken, blacklistToken } = require("../utils/authMiddleware");
const router = Router();

const generateRandomPassword = () => {
  const length = 8;
  const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()";
  let password = "";
  for (let i = 0; i < length; i++) {
    const randomIndex = Math.floor(Math.random() * charset.length);
    password += charset[randomIndex];
  }
  return password;
};

// Function to generate a 6-digit OTP
const generateOTP = () => Math.floor(100000 + Math.random() * 900000);

// Test route
router.get("/", (req, res) => {
  res.status(200).json("Server on 3000 and database is connected");
});

// Only these three routes are public (no token required)
router.post("/login", async (req, res) => {
  const { username, password } = req.body;

  mysqlConnection.query("SELECT * FROM qams_users WHERE username = ? AND archived = FALSE;", [username], async (error, rows) => {
    if (error) {
      console.log(error);
      return res.status(500).json({ Status: "Error during login" });
    }

    if (rows.length === 0) {
      return res.status(401).json({ Status: "Invalid credentials" });
    }

    const user = rows[0];

    try {
      const isMatch = await bcrypt.compare(password, user.password);

      if (!isMatch) {
        return res.status(401).json({ Status: "Invalid credentials" });
      }

      // Check user type before proceeding with OTP logic
      if (user.user_type !== 7) {
        if (!user.activate) {
          return res.status(403).json({ Status: "Account not activated", activate: false });
        }

        // OTP generation and sending (same as before)
        mysqlConnection.query("DELETE FROM qams_user_otps WHERE username = ?", [username], (delErr) => {
          if (delErr) {
            console.log(delErr);
            return res.status(500).json({ Status: "Error clearing old OTP" });
          }

          const otp = generateOTP();
          const expiresAt = new Date(Date.now() + 2 * 60 * 1000);

          mysqlConnection.query("INSERT INTO qams_user_otps (username, otp, expires_at) VALUES (?, ?, ?)", [username, otp, expiresAt], (err) => {
            if (err) {
              console.log(err);
              return res.status(500).json({ Status: "Error saving OTP" });
            }

            const mailOptions = {
              from: "Center for Quality Assurance, PLSP <plspcenterforqualityassurance@gmail.com>",
              to: user.email,
              subject: "Your One-Time Password (OTP)",
              html: `<p>Dear ${user.username},</p>
                          <p>Your OTP for login is: <strong>${otp}</strong></p>
                          <p>This OTP is valid for 2 minutes.</p>`,
            };
            sendMail(mailOptions);

            res.json({
              Status: "OTP Sent",
              username: user.username,
              activate: user.activate,
            });
          });
        });
      } else {
        // User type 7 - Direct login, no OTP required
        // Generate JWT token
        const { generateToken } = require("../utils/authMiddleware");
        const token = generateToken({ id: user.user_id, role: user.user_type });
        const expiresAt = new Date(Date.now() + 60 * 60 * 8000); // 1 hour
        res.json({
          user_id: user.user_id,
          account_name: user.account_name,
          username: user.username,
          email: user.email,
          user_type: user.user_type,
          designation: user.designation,
          date_created: user.date_created,
          activate: user.activate,
          access_path: user.access_path,
          token,
          expiresAt,
        });
      }
    } catch (err) {
      console.log(err);
      return res.status(500).json({ Status: "Error during login" });
    }
  });
});

router.post("/verify-otp", async (req, res) => {
  const { username, otp } = req.body;

  // 1️⃣ Ensure expired OTPs are removed first
  mysqlConnection.query("DELETE FROM qams_user_otps WHERE expires_at < NOW();", (delErr) => {
    if (delErr) {
      console.error(delErr);
      return res.status(500).json({ status: "error", message: "Database error while cleaning up expired OTPs" });
    }

    // 2️⃣ Check if OTP is valid
    mysqlConnection.query("SELECT * FROM qams_user_otps WHERE username = ? AND otp = ? AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1;", [username, otp], (error, rows) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ status: "error", message: "Database query error" });
      }

      if (rows.length === 0) {
        return res.status(400).json({ status: "invalid", message: "Invalid or expired OTP" });
      }

      // 3️⃣ Delete OTP securely after verification
      mysqlConnection.query("DELETE FROM qams_user_otps WHERE username = ? AND otp = ? LIMIT 1", [username, otp], (deleteError) => {
        if (deleteError) {
          console.log(deleteError);
          return res.status(500).json({ status: "error", message: "Error deleting OTP" });
        }

        // 4️⃣ Fetch user details
        mysqlConnection.query("SELECT * FROM qams_users WHERE username = ?;", [username], (userError, userRows) => {
          if (userError || userRows.length === 0) {
            return res.status(500).json({ status: "error", message: "User retrieval failed" });
          }

          const user = userRows[0];
          // Generate JWT token
          const { generateToken } = require("../utils/authMiddleware");
          const token = generateToken({ id: user.user_id, role: user.user_type });
          const expiresAt = new Date(Date.now() + 60 * 60 * 8000); // 1 hour
          res.json({
            user_id: user.user_id,
            account_name: user.account_name,
            username: user.username,
            email: user.email,
            user_type: user.user_type,
            designation: user.designation,
            date_created: user.date_created,
            activate: user.activate,
            access_path: user.access_path,
            token,
            expiresAt,
          });
        });
      });
    });
  });
});

router.post("/login_old", (req, res) => {
  const { username, password } = req.body;

  mysqlConnection.query("SELECT * FROM qams_users WHERE username = ? AND archived = FALSE;", [username], async (error, rows) => {
    if (!error) {
      if (rows.length > 0) {
        // User found, compare the password
        const user = rows[0];
        const isMatch = await bcrypt.compare(password, user.password);

        if (isMatch) {
          // Passwords match, login success
          const { generateToken } = require("../utils/authMiddleware");
          const token = generateToken({ id: user.user_id, role: user.user_type });
          const expiresAt = new Date(Date.now() + 60 * 60 * 8000); // 1 hour
          res.json({
            user_id: user.user_id,
            account_name: user.account_name,
            username: user.username,
            email: user.email,
            user_type: user.user_type,
            designation: user.designation,
            date_created: user.date_created,
            activate: user.activate,
            access_path: user.access_path,
            token,
            expiresAt,
          });
          console.log("User logged in:", user.token);
        } else {
          // Invalid password
          res.status(401).json({ Status: "Invalid credentials" });
        }
      } else {
        // User not found
        res.status(401).json({ Status: "Invalid credentials" });
      }
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error during login" });
    }
  });
});

// All other routes require authentication
router.use((req, res, next) => {
  // Allow the three public routes
  if ((req.method === "POST" && req.path === "/login") || (req.method === "POST" && req.path === "/verify-otp") || (req.method === "POST" && req.path === "/login_old")) {
    return next();
  }
  authenticateToken(req, res, next);
});

// Add this middleware to prevent caching for all announcement routes
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Get all users
router.get("/all", (req, res) =>
  mysqlConnection.query("SELECT * FROM qams_users WHERE activate = TRUE AND archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching users" });
    }
  })
);

// Get archived users
router.get("/archived", (req, res) =>
  mysqlConnection.query("SELECT * FROM qams_users WHERE archived = TRUE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching archived users" });
    }
  })
);

// Get college and accreditors
router.get("/college_area/:designation", (req, res) => {
  const { designation } = req.params;
  mysqlConnection.query(
    `
    SELECT * 
    FROM qams_users 
    WHERE 
    user_type = 6 AND 
    archived = FALSE AND 
    FIND_IN_SET(?, designation);
`,
    [designation],
    (error, rows) => {
      if (!error) {
        res.json(rows);
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error fetching users" });
      }
    }
  );
});
// Get all users' username, account_name, and email separately
router.get("/users_item", (req, res) => {
  const query = "SELECT username, account_name, email FROM qams_users";

  mysqlConnection.query(query, (error, results) => {
    if (error) {
      return res.status(500).json({ Status: "Error", message: error });
    }

    console.log("DB Results:", results); // 🐛 debug log

    if (!results || results.length === 0) {
      return res.json({ Status: "No data found" });
    }

    const usernames = results.map((row) => row.username);
    const accountNames = results.map((row) => row.account_name);
    const emails = results.map((row) => row.email);

    res.json({
      metadata: {
        username: usernames,
        account_name: accountNames,
        email: emails,
      },
    });
  });
});

// Get requesting users
router.get("/request", (req, res) =>
  mysqlConnection.query("SELECT * FROM qams_users WHERE activate = FALSE AND archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching archived users" });
    }
  })
);

// Get all area chief users with area access
router.get("/area_access", (req, res) =>
  mysqlConnection.query("SELECT * FROM qams_users WHERE user_type = 3 AND archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching users" });
    }
  })
);

// Get all dean users with college access
router.get("/dean_access", (req, res) =>
  mysqlConnection.query("SELECT * FROM qams_users WHERE user_type = 5 AND archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching users" });
    }
  })
);

// Get all college users with program access
router.get("/college_access", (req, res) =>
  mysqlConnection.query("SELECT * FROM qams_users WHERE user_type = 6 AND activate = TRUE AND archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching users" });
    }
  })
);

// Get all accreditors users with program access
router.get("/accreditor_access", (req, res) =>
  mysqlConnection.query("SELECT * FROM qams_users WHERE user_type = 7 AND activate = TRUE AND archived = FALSE;", (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching users" });
    }
  })
);

// Get user by ID
router.get("/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query("SELECT * FROM qams_users WHERE user_id = ?;", [user_id], (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching user" });
    }
  });
});

router.get("/not/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query("SELECT * FROM qams_users WHERE user_id != ? AND user_type IN (1, 4, 5) ORDER BY account_name ASC;", [user_id], (error, rows) => {
    if (!error) {
      res.json(rows);
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error fetching users" });
    }
  });
});

// Create new user
router.post("/", async (req, res) => {
  const { account_name, username, email, user_type, designation } = req.body;

  try {
    // Check if account_name or username already exists
    mysqlConnection.query("SELECT account_name, username FROM qams_users WHERE account_name = ? OR username = ?", [account_name, username], async (error, rows) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error checking account name or username" });
      }

      let accountNameExists = false;
      let usernameExists = false;
      rows.forEach((row) => {
        if (row.account_name === account_name) accountNameExists = true;
        if (row.username === username) usernameExists = true;
      });

      if (accountNameExists && usernameExists) {
        return res.status(409).json({ Status: "Account name and username already exist" });
      } else if (accountNameExists) {
        return res.status(409).json({ Status: "Account name already exists" });
      } else if (usernameExists) {
        return res.status(409).json({ Status: "Username already exists" });
      }

      mysqlConnection.query("SELECT * FROM qams_users WHERE email = ?", [email], async (error, rows) => {
        if (error) {
          console.log(error);
          return res.status(500).json({ Status: "Error checking email" });
        }

        if (rows.length > 0) {
          // Email already exists
          return res.status(409).json({ Status: "Email already exists" });
        }

        // Generate a random password
        const randomPassword = generateRandomPassword();

        // Hash the password before saving
        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(randomPassword, saltRounds);

        // Proceed with user creation using the hashed password
        mysqlConnection.query(
          "INSERT INTO qams_users (account_name, username, email, user_type, designation, activate, password) VALUES (?, ?, ?, ?, ?, 1, ?);",
          [account_name, username, email, user_type, designation, hashedPassword],
          (error) => {
            if (!error) {
              // Emit event after successful user creation
              req.app.get("io").emit("users_updated", { type: "created", username });
              // Send email with the generated password
              const mailOptions = {
                from: "Center for Quality Assurance, PLSP <plspcenterforqualityassurance@gmail.com>",
                to: email,
                subject: "Here is your full detail of the created account",
                html: `<p>Dear user, </p>
              <p>Your account have been fully cretaed.<p>
              </p> Here is your assigned account name: <strong>${account_name},</strong></p>
              </p> Here is your assigned username: <strong>${username},</strong></p>
              </p> Here is your generated password: <strong>${randomPassword},</strong></p>
              </p> Here is your assigned designation: <strong>${designation}.</strong></p>`,
              };

              sendMail(mailOptions);

              res.json({ Status: "User created, password sent via email" });
            } else {
              console.log(error);
              res.status(500).json({ Status: "Error saving user" });
            }
          }
        );
      });
    });
  } catch (err) {
    console.log(err);
    res.status(500).json({ Status: "Server error" });
  }
});

// Create college area new user
router.post("/dean", async (req, res) => {
  const { account_name, username, email, user_type, designation } = req.body;

  try {
    // Check if account_name or username already exists
    mysqlConnection.query("SELECT account_name, username FROM qams_users WHERE account_name = ? OR username = ?", [account_name, username], async (error, rows) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error checking account name or username" });
      }

      let accountNameExists = false;
      let usernameExists = false;
      rows.forEach((row) => {
        if (row.account_name === account_name) accountNameExists = true;
        if (row.username === username) usernameExists = true;
      });

      if (accountNameExists && usernameExists) {
        return res.status(409).json({ Status: "Account name and username already exist" });
      } else if (accountNameExists) {
        return res.status(409).json({ Status: "Account name already exists" });
      } else if (usernameExists) {
        return res.status(409).json({ Status: "Username already exists" });
      }

      mysqlConnection.query("SELECT * FROM qams_users WHERE email = ?", [email], async (error, rows) => {
        if (error) {
          console.log(error);
          return res.status(500).json({ Status: "Error checking email" });
        }

        if (rows.length > 0) {
          // Email already exists
          return res.status(409).json({ Status: "Email already exists" });
        }

        // Generate a random password
        const randomPassword = generateRandomPassword();

        // Hash the password before saving
        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(randomPassword, saltRounds);

        // Proceed with user creation using the hashed password
        mysqlConnection.query(
          "INSERT INTO qams_users (account_name, username, email, user_type, designation, activate, password) VALUES (?, ?, ?, ?, ?, 0, ?);",
          [account_name, username, email, user_type, designation, hashedPassword],
          (error) => {
            if (!error) {
              // Emit event after successful user creation
              req.app.get("io").emit("users_updated", { type: "created", username });
              // Send email with the generated password
              const mailOptions = {
                from: "Center for Quality Assurance, PLSP <plspcenterforqualityassurance@gmail.com>",
                to: email,
                subject: "Here is your full detail of the created account",
                html: `<p>Dear user, </p>
              <p>Your account have been fully cretaed.<p>
              </p> Here is your assigned account name: <strong>${account_name},</strong></p>
              </p> Here is your assigned username: <strong>${username},</strong></p>
              </p> Here is your generated password: <strong>${randomPassword},</strong></p>
              </p> Here is your assigned designation: <strong>${designation}.</strong></p>`,
              };

              sendMail(mailOptions);

              res.json({ Status: "User created, password sent via email" });
            } else {
              console.log(error);
              res.status(500).json({ Status: "Error saving user" });
            }
          }
        );
      });
    });
  } catch (err) {
    console.log(err);
    res.status(500).json({ Status: "Server error" });
  }
});

// Create new accreditor
router.post("/accreditor", async (req, res) => {
  const { account_name, username, password, user_type, designation } = req.body;

  try {
    // Check if account_name or username already exists
    mysqlConnection.query("SELECT account_name, username FROM qams_users WHERE account_name = ? OR username = ?", [account_name, username], async (error, rows) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error checking account name or username" });
      }

      let accountNameExists = false;
      let usernameExists = false;
      rows.forEach((row) => {
        if (row.account_name === account_name) accountNameExists = true;
        if (row.username === username) usernameExists = true;
      });

      if (accountNameExists && usernameExists) {
        return res.status(409).json({ Status: "Account name and username already exist" });
      } else if (accountNameExists) {
        return res.status(409).json({ Status: "Account name already exists" });
      } else if (usernameExists) {
        return res.status(409).json({ Status: "Username already exists" });
      }

      // Hash the provided password before saving
      const saltRounds = 10;
      const hashedPassword = await bcrypt.hash(password, saltRounds);

      // Proceed with user creation using the provided password
      mysqlConnection.query(
        "INSERT INTO qams_users (account_name, username, user_type, designation, activate, password) VALUES (?, ?, ?, ?, 1, ?);",
        [account_name, username, user_type, designation, hashedPassword],
        (error) => {
          if (!error) {
            // Emit event after successful user creation
            req.app.get("io").emit("users_updated", { type: "created", username });
            res.json({ Status: "Accreditor created successfully" });
          } else {
            console.log(error);
            res.status(500).json({ Status: "Error saving accreditor" });
          }
        }
      );
    });
  } catch (err) {
    console.log(err);
    res.status(500).json({ Status: "Server error" });
  }
});

// Create new accreditor
router.post("/test", async (req, res) => {
  const { account_name, username, email, password, user_type, designation } = req.body;

  try {
    // Check if account_name or username already exists
    mysqlConnection.query("SELECT account_name, username FROM qams_users WHERE account_name = ? OR username = ?", [account_name, username], async (error, rows) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error checking account name or username" });
      }

      let accountNameExists = false;
      let usernameExists = false;
      rows.forEach((row) => {
        if (row.account_name === account_name) accountNameExists = true;
        if (row.username === username) usernameExists = true;
      });

      if (accountNameExists && usernameExists) {
        return res.status(409).json({ Status: "Account name and username already exist" });
      } else if (accountNameExists) {
        return res.status(409).json({ Status: "Account name already exists" });
      } else if (usernameExists) {
        return res.status(409).json({ Status: "Username already exists" });
      }

      // Hash the provided password before saving
      const saltRounds = 10;
      const hashedPassword = await bcrypt.hash(password, saltRounds);

      // Proceed with user creation using the provided password
      mysqlConnection.query(
        "INSERT INTO qams_users (account_name, username, email, user_type, designation, activate, password) VALUES (?, ?, ?, ?, ?, 1, ?);",
        [account_name, username, email, user_type, designation, hashedPassword],
        (error) => {
          if (!error) {
            // Emit event after successful user creation
            req.app.get("io").emit("users_updated", { type: "created", username });
            res.json({ Status: "User created successfully" });
          } else {
            console.log(error);
            res.status(500).json({ Status: "Error saving user" });
          }
        }
      );
    });
  } catch (err) {
    console.log(err);
    res.status(500).json({ Status: "Server error" });
  }
});

// Check if email exists in the database
router.post("/check-email", (req, res) => {
  const { email } = req.body;

  mysqlConnection.query("SELECT password FROM qams_users WHERE email = ?;", [email], (error, rows) => {
    if (error) {
      console.error(error);
      return res.status(500).json({ status: "error", message: "Internal server error" });
    }

    if (rows.length > 0) {
      const user = rows[0];
      if (!user.password) {
        // Password is null
        return res.status(200).json({ status: "password_null", message: "Password is null" });
      }
      // Password exists
      return res.status(200).json({ status: "password_exists", message: "Password exists" });
    } else {
      // Email not found
      return res.status(404).json({ status: "not_found", message: "Email not found" });
    }
  });
});

// Update user
router.put("/:user_id", async (req, res) => {
  const { user_id } = req.params;
  const { account_name, username, email, user_type, designation } = req.body;

  try {
    // Check if account_name or username already exists for another user
    mysqlConnection.query("SELECT account_name, username FROM qams_users WHERE (account_name = ? OR username = ?) AND user_id != ?", [account_name, username, user_id], async (error, rows) => {
      if (error) {
        console.log(error);
        return res.status(500).json({ Status: "Error checking account name or username" });
      }
      let accountNameExists = false;
      let usernameExists = false;
      rows.forEach((row) => {
        if (row.account_name === account_name) accountNameExists = true;
        if (row.username === username) usernameExists = true;
      });
      if (accountNameExists && usernameExists) {
        return res.status(409).json({ Status: "Account name and username already exist" });
      } else if (accountNameExists) {
        return res.status(409).json({ Status: "Account name already exists" });
      } else if (usernameExists) {
        return res.status(409).json({ Status: "Username already exists" });
      }

      // Fetch existing user to compare the current email
      mysqlConnection.query("SELECT * FROM qams_users WHERE user_id = ?", [user_id], async (error, results) => {
        if (error) {
          console.log(error);
          return res.status(500).json({ Status: "Error fetching user" });
        }

        if (results.length === 0) {
          return res.status(404).json({ Status: "User not found" });
        }

        const currentUser = results[0];
        const oldEmail = currentUser.email;

        // Update the user
        if (oldEmail !== email) {
          // Email changed: generate new password
          const randomPassword = generateRandomPassword();
          const saltRounds = 10;
          const hashedPassword = await bcrypt.hash(randomPassword, saltRounds);

          mysqlConnection.query(
            "UPDATE qams_users SET account_name = ?, username = ?, email = ?, user_type = ?, designation = ?, password = ? WHERE user_id = ?;",
            [account_name, username, email, user_type, designation, hashedPassword, user_id],
            (updateError) => {
              if (updateError) {
                console.log(updateError);
                return res.status(500).json({ Status: "Error updating user" });
              }
              req.app.get("io").emit("users_updated", { type: "updated", user_id });
              // Send email with the generated password
              const mailOptions = {
                from: "Center for Quality Assurance, PLSP <plspcenterforqualityassurance@gmail.com>",
                to: email,
                subject: "Your account information has been updated (New Password)",
                html: `<p>Dear user,</p>
          <p>Your account information has been updated and a new password has been generated.</p>
          <p><strong>Account Name:</strong> ${account_name}</p>
          <p><strong>Username:</strong> ${username}</p>
          <p><strong>Designation:</strong> ${designation}</p>
          <p><strong>New Password:</strong> ${randomPassword}</p>`,
              };
              sendMail(mailOptions);
              res.json({ Status: "User Updated, new password sent via email" });
            }
          );
        } else {
          // Email not changed: update as before
          mysqlConnection.query(
            "UPDATE qams_users SET account_name = ?, username = ?, email = ?, user_type = ?, designation = ? WHERE user_id = ?;",
            [account_name, username, email, user_type, designation, user_id],
            (updateError) => {
              if (updateError) {
                console.log(updateError);
                return res.status(500).json({ Status: "Error updating user" });
              }
              req.app.get("io").emit("users_updated", { type: "updated", user_id });
              res.json({ Status: "User Updated" });
            }
          );
        }
      });
    });
  } catch (err) {
    console.log(err);
    res.status(500).json({ Status: "Server error" });
  }
});

// Update password to null
router.put("/password-null/:user_id", (req, res) => {
  const { user_id } = req.params;

  mysqlConnection.query("UPDATE qams_users SET password = NULL WHERE user_id = ?;", [user_id], (error) => {
    if (!error) {
      res.json({ Status: "Password set to null" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error updating password to null" });
    }
  });
});

// Update password if email exists and password is null or empty (using email as a parameter)
router.put("/update-password/:email", async (req, res) => {
  const { email } = req.params;
  const { newPassword } = req.body;

  mysqlConnection.query("SELECT * FROM qams_users WHERE email = ?;", [email], async (error, rows) => {
    if (error) {
      console.log(error);
      return res.status(500).json({ Status: "Error checking email" });
    }

    if (rows.length > 0) {
      const user = rows[0];

      // Check if the password is null or empty
      if (!user.password || user.password.trim() === "") {
        // Password is null or empty, proceed to change the password
        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(newPassword, saltRounds);

        mysqlConnection.query("UPDATE qams_users SET password = ? WHERE email = ?;", [hashedPassword, email], (error) => {
          if (!error) {
            res.json({ Status: "Password updated successfully" });
          } else {
            console.log(error);
            res.status(500).json({ Status: "Error updating password" });
          }
        });
      } else {
        // Password is not null or empty
        res.status(403).json({ Status: "Go to Super Admin" });
      }
    } else {
      // Email not found
      res.status(404).json({ Status: "Email not found" });
    }
  });
});

// Update password for accreditor by email (no need to check for null/empty password)
router.put("/update-password/:user_id", async (req, res) => {
  const { user_id } = req.params;
  const { newPassword } = req.body;

  if (!user_id || !newPassword) {
    return res.status(400).json({ Status: "newPassword are required" });
  }

  try {
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(newPassword, saltRounds);
    mysqlConnection.query("UPDATE qams_users SET password = ? WHERE user_id = ?;", [hashedPassword, user_id], (error, result) => {
      if (!error) {
        if (result.affectedRows > 0) {
          res.json({ Status: "Password updated successfully" });
        } else {
          res.status(404).json({ Status: "User not found" });
        }
      } else {
        console.log(error);
        res.status(500).json({ Status: "Error updating password" });
      }
    });
  } catch (err) {
    console.log(err);
    res.status(500).json({ Status: "Server error" });
  }
});

// Approve user
router.put("/approve/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query("UPDATE qams_users SET activate = TRUE WHERE user_id = ?;", [user_id], (error) => {
    if (!error) {
      res.json({ Status: "User Approved" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error updating user" });
    }
  });
});

// Toggle user access path
router.put("/accesspath/:user_id", (req, res) => {
  const { user_id } = req.params;
  const { access_path } = req.body;
  mysqlConnection.query("UPDATE qams_users SET access_path = ? WHERE user_id = ?;", [access_path, user_id], (error) => {
    if (!error) {
      res.json({ Status: "Access path updated", access_path });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error updating access path" });
    }
  });
});

router.put("/accreditor/giveaccess", (req, res) => {
  const { designations } = req.body;
  if (!Array.isArray(designations) || designations.length === 0) {
    return res.status(400).json({ Status: "Invalid or missing designations array" });
  }

  // Join the designations array into a comma-separated string for SQL's FIND_IN_SET
  const designationsString = designations.join(",");

  const query = `
    UPDATE qams_users 
    SET access_path = TRUE 
    WHERE 
      user_type = 7 AND 
      activate = TRUE AND
      archived = FALSE AND 
      (${designations.map(() => "FIND_IN_SET(?, designation)").join(" OR ")});
  `;

  mysqlConnection.query(query, designations, (error, result) => {
    if (!error) {
      res.json({ Status: "Success", AffectedRows: result.affectedRows });
    } else {
      console.error(error);
      res.status(500).json({ Status: "Error updating users" });
    }
  });
});

router.put("/accreditor/removeaccess", (req, res) => {
  const { designations } = req.body;
  if (!Array.isArray(designations) || designations.length === 0) {
    return res.status(400).json({ Status: "Invalid or missing designations array" });
  }

  // Join the designations array into a comma-separated string for SQL's FIND_IN_SET
  const designationsString = designations.join(",");

  const query = `
    UPDATE qams_users 
    SET access_path = FALSE 
    WHERE 
      user_type = 7 AND 
      activate = TRUE AND
      archived = FALSE AND 
      (${designations.map(() => "FIND_IN_SET(?, designation)").join(" OR ")});
  `;

  mysqlConnection.query(query, designations, (error, result) => {
    if (!error) {
      res.json({ Status: "Success", AffectedRows: result.affectedRows });
    } else {
      console.error(error);
      res.status(500).json({ Status: "Error updating users" });
    }
  });
});

router.put("/collegearea/giveaccess", (req, res) => {
  const { designations } = req.body;
  if (!Array.isArray(designations) || designations.length === 0) {
    return res.status(400).json({ Status: "Invalid or missing designations array" });
  }

  // Join the designations array into a comma-separated string for SQL's FIND_IN_SET
  const designationsString = designations.join(",");

  const query = `
    UPDATE qams_users 
    SET access_path = TRUE 
    WHERE 
      user_type = 6 AND 
      activate = TRUE AND
      archived = FALSE AND 
      (${designations.map(() => "FIND_IN_SET(?, designation)").join(" OR ")});
  `;

  mysqlConnection.query(query, designations, (error, result) => {
    if (!error) {
      res.json({ Status: "Success", AffectedRows: result.affectedRows });
    } else {
      console.error(error);
      res.status(500).json({ Status: "Error updating users" });
    }
  });
});

router.put("/collegearea/removeaccess", (req, res) => {
  const { designations } = req.body;
  if (!Array.isArray(designations) || designations.length === 0) {
    return res.status(400).json({ Status: "Invalid or missing designations array" });
  }

  // Join the designations array into a comma-separated string for SQL's FIND_IN_SET
  const designationsString = designations.join(",");

  const query = `
    UPDATE qams_users 
    SET access_path = FALSE 
    WHERE 
      user_type = 6 AND 
      activate = TRUE AND
      archived = FALSE AND 
      (${designations.map(() => "FIND_IN_SET(?, designation)").join(" OR ")});
  `;

  mysqlConnection.query(query, designations, (error, result) => {
    if (!error) {
      res.json({ Status: "Success", AffectedRows: result.affectedRows });
    } else {
      console.error(error);
      res.status(500).json({ Status: "Error updating users" });
    }
  });
});

// Archive user
router.delete("/archive/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query("UPDATE qams_users SET archived = TRUE WHERE user_id = ?;", [user_id], (error) => {
    if (!error) {
      // Emit event after successful archive
      req.app.get("io").emit("users_updated", { type: "archived", user_id });
      res.json({ Status: "User archived" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error archiving user" });
    }
  });
});

// Permanently delete user
router.delete("/delete/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query("DELETE FROM qams_users WHERE user_id = ?;", [user_id], (error) => {
    if (!error) {
      // Emit event after successful delete
      req.app.get("io").emit("users_updated", { type: "deleted", user_id });
      res.json({ Status: "User permanently deleted" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error permanently deleting user" });
    }
  });
});

// Recover user
router.put("/recover/:user_id", (req, res) => {
  const { user_id } = req.params;
  mysqlConnection.query("UPDATE qams_users SET archived = FALSE WHERE user_id = ?;", [user_id], (error) => {
    if (!error) {
      // Emit event after successful recover
      req.app.get("io").emit("users_updated", { type: "recovered", user_id });
      res.json({ Status: "User Recovered" });
    } else {
      console.log(error);
      res.status(500).json({ Status: "Error recovering user" });
    }
  });
});

router.post("/logout", (req, res) => {
  const authHeader = req.headers["authorization"];
  console.log("Authorization header:", authHeader);

  if (!authHeader) {
    return res.status(400).json({ message: "No authorization header provided" });
  }

  const token = authHeader.split(" ")[1];
  if (!token) {
    return res.status(400).json({ message: "No token provided" });
  }

  blacklistToken(token);
  console.log("User logged out, token blacklisted:", token);
  res.json({ Status: "Logged out" });
});

module.exports = router;
