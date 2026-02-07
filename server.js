require("dotenv").config();

/* ================= CORE ================= */
const express = require("express");
const bodyParser = require("body-parser");
const sqlite3 = require("sqlite3").verbose();
const session = require("express-session");
const path = require("path");
const cors = require("cors");
const multer = require("multer");
const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");
const fs = require("fs");
const { PythonShell } = require("python-shell");
const { URL } = require('url');

/* ================= APP ================= */
const app = express();
const db = new sqlite3.Database("users.db");

/* ================= MIDDLEWARE ================= */
app.use(cors({
  origin: "http://localhost:3000",
  credentials: true
}));

app.use(bodyParser.json({ limit: '500mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '500mb' }));

/* ================= SESSION ================= */
app.use(session({
  secret: "mySecretKey",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: false,
    sameSite: "lax",
    maxAge: 24 * 60 * 60 * 1000
  }
}));

/* ================= STATIC ================= */
app.use("/models", express.static(path.join(__dirname, "models")));
app.use("/videos", express.static(path.join(__dirname, "videos")));

/* ================= AWS S3 CLIENT ================= */
const s3 = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY,
    secretAccessKey: process.env.AWS_SECRET_KEY
  }
});

/* ================= EXTRACT SUBJECT NAME ================= */
function extractSubjectName(domain) {
  console.log(`🔍 Extracting subject from: "${domain}"`);

  if (!domain || domain === "unknown") {
    return "unknown";
  }

  const parts = domain.split('_');
  console.log(`🔍 Split parts:`, parts);

  if (parts.length >= 2) {
    const subject = parts.slice(1).join('_');
    console.log(`🔍 Subject after slice/join: "${subject}"`);

    const cleaned = subject.replace(/[^a-zA-Z0-9_]/g, '_');
    console.log(`🔍 Cleaned subject: "${cleaned}"`);

    if (cleaned && cleaned !== '_') {
      return cleaned;
    }
  }

  const subject = domain.replace(/^\d+_/, '');
  console.log(`🔍 Subject after regex: "${subject}"`);

  if (subject && subject !== domain) {
    const cleaned = subject.replace(/[^a-zA-Z0-0_]/g, '_');
    return cleaned || "unknown";
  }

  const cleaned = domain.replace(/[^a-zA-Z0-9_]/g, '_');
  return cleaned || "unknown";
}

/* ================= DATABASE SETUP ================= */
const setupDatabase = () => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password TEXT,
      email TEXT
    )
  `, (err) => {
    if (err) console.error("Error creating users table:", err);
    else console.log("✅ Users table ready");
  });

  db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='answers'", (err, row) => {
    if (err) {
      console.error("Error checking answers table:", err);
      return;
    }

    if (!row) {
      console.log("📊 Creating answers table...");
      db.run(`
        CREATE TABLE answers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT,
          question INTEGER,
          video_filename TEXT,
          domain TEXT,
          subject_name TEXT,
          session_id TEXT,
          timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `, (err) => {
        if (err) console.error("Error creating answers table:", err);
        else console.log("✅ Answers table created successfully");
      });
    } else {
      console.log("✅ Answers table already exists");
      
      // Check if session_id column exists, add it if not
      db.all("PRAGMA table_info(answers)", (err, columns) => {
        if (err) {
          console.error("Error checking columns:", err);
          return;
        }
        
        const hasSessionId = columns.some(col => col.name === 'session_id');
        if (!hasSessionId) {
          console.log("➕ Adding session_id column to answers table...");
          db.run("ALTER TABLE answers ADD COLUMN session_id TEXT", (err) => {
            if (err) console.error("Error adding session_id column:", err);
            else console.log("✅ Added session_id column to answers table");
          });
        }
      });
    }
  });

  db.run(`
    INSERT OR IGNORE INTO users (username, password, email) 
    VALUES ('testuser', 'testpass', 'test@example.com')
  `, (err) => {
    if (err) console.error("Error creating test user:", err);
    else console.log("✅ Test user ready (testuser/testpass)");
  });
};

setupDatabase();

/* ================= GET USER INFO ================= */
app.get("/get-user-info", (req, res) => {
  console.log("🔍 Get user info request");

  if (!req.session.loggedIn) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  res.json({
    success: true,
    username: req.session.username
  });
});

/* ================= AUTH ================= */
app.post("/register", (req, res) => {
  const { username, password, email } = req.body;
  console.log(`📝 Registration attempt for: ${username}`);

  db.run(
    "INSERT INTO users VALUES (NULL,?,?,?)",
    [username, password, email],
    function (err) {
      if (err) {
        console.error("❌ Registration error:", err);
        res.status(400).json({ error: "User exists" });
      } else {
        console.log(`✅ User ${username} registered successfully`);
        res.json({ success: true });
      }
    }
  );
});

app.post("/login", (req, res) => {
  const { username, password } = req.body;
  console.log(`🔐 Login attempt for: ${username}`);

  db.get(
    "SELECT * FROM users WHERE username=? AND password=?",
    [username, password],
    (err, row) => {
      if (err) {
        console.error("❌ Login database error:", err);
        return res.json({ success: false, error: "Database error" });
      }

      if (row) {
        req.session.loggedIn = true;
        req.session.username = username;
        console.log(`✅ Login successful for ${username}`);
        res.json({ success: true, username: username });
      } else {
        console.log(`❌ Login failed for ${username}`);
        res.json({ success: false, error: "Invalid credentials" });
      }
    }
  );
});

/* ================= CHECK SESSION ================= */
app.get("/check-session", (req, res) => {
  console.log("🔍 Check-session called");

  if (req.session.loggedIn) {
    res.json({
      loggedIn: true,
      username: req.session.username
    });
  } else {
    res.json({ loggedIn: false });
  }
});

/* ================= USER INFO ================= */
app.get("/user-info", (req, res) => {
  console.log("🔍 User info request");

  if (!req.session.loggedIn) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  db.get(
    "SELECT username, email FROM users WHERE username = ?",
    [req.session.username],
    (err, row) => {
      if (err) {
        console.error("❌ Error fetching user info:", err);
        return res.status(500).json({ error: "Database error" });
      }

      if (row) {
        res.json({
          success: true,
          user: {
            username: row.username,
            email: row.email
          }
        });
      } else {
        res.status(404).json({ error: "User not found" });
      }
    }
  );
});

/* ================= GET VIDEOS ================= */
app.get("/get-videos", (req, res) => {
  const domain = req.query.domain;
  if (!domain) {
    return res.status(400).json({ error: "Domain parameter required" });
  }

  const folder = path.join(__dirname, "videos", domain);

  if (!fs.existsSync(folder)) {
    console.log(`📁 Folder not found: ${folder}`);
    return res.status(404).json({ error: "Folder not found" });
  }

  try {
    const files = fs.readdirSync(folder);
    const videoFiles = files.filter(f =>
      /\.(mp4|mov|webm|avi|mkv|wmv)$/i.test(f)
    );

    console.log(`✅ Found ${videoFiles.length} videos in ${domain}`);
    res.json(videoFiles);
  } catch (err) {
    console.error("❌ Error reading videos:", err);
    res.status(500).json({ error: "Error reading video folder" });
  }
});

/* ================= UPLOAD ANSWER USING MULTER MEMORY STORAGE ================= */
const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 500 * 1024 * 1024 // 500MB limit
  }
});

app.post("/upload-answer", uploadMemory.single("video"), async (req, res) => {
  console.log("✅ Uploading to AWS S3");

  if (!req.session.loggedIn) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }

  console.log("📦 Received form data:", req.body);
  console.log("📁 File info:", {
    originalname: req.file.originalname,
    mimetype: req.file.mimetype,
    size: req.file.size
  });

  const { question, domain, sessionId, username: frontendUsername } = req.body;

  if (!question || !domain) {
    return res.status(400).json({
      error: "Missing required fields",
      question: question,
      domain: domain
    });
  }

  // Use session username or frontend provided username
  const username = req.session.username || frontendUsername || 'anonymous';
  const currentSessionId = sessionId || `Interview1_${new Date().toISOString().split('T')[0].replace(/-/g, '')}`;

  // Extract subject name
  const subjectName = extractSubjectName(domain);
  console.log(`🎯 Final subject name: "${subjectName}"`);

  console.log(`📁 Session Info:`, {
    sessionId: currentSessionId,
    username: username,
    subjectName: subjectName,
    question: question,
    domain: domain
  });

  // 🔴 UPDATED: Create S3 key with session folder structure
  const now = new Date();
  const timestamp =
    now.getFullYear() +
    "-" +
    (now.getMonth() + 1).toString().padStart(2, '0') +
    "-" +
    now.getDate().toString().padStart(2, '0') +
    "_" +
    now.getHours().toString().padStart(2, '0') +
    now.getMinutes().toString().padStart(2, '0') +
    now.getSeconds().toString().padStart(2, '0');

  // Format: InterviewAns/{username}/{subjectName}/{sessionId}/{filename}
  const filename = req.file.originalname || `${currentSessionId}_${subjectName}_q${question}_${timestamp}.webm`;
  const s3Key = `InterviewAns/${username}/${subjectName}/${currentSessionId}/${filename}`;

  console.log(`📁 S3 Key: ${s3Key}`);
  console.log(`👤 Username: ${username}`);
  console.log(`📚 Subject: ${subjectName}`);
  console.log(`📁 Session: ${currentSessionId}`);
  console.log(`❓ Question: ${question}`);
  console.log(`🏷️ Domain: ${domain}`);

  try {
    // Upload to S3
    const command = new PutObjectCommand({
      Bucket: process.env.AWS_BUCKET_NAME,
      Key: s3Key,
      Body: req.file.buffer,
      ContentType: req.file.mimetype,
      Metadata: {
        username: username,
        subject: subjectName,
        session: currentSessionId,
        question: question.toString(),
        domain: domain
      }
    });

    const s3Response = await s3.send(command);
    console.log("✅ File uploaded to S3 successfully");

    // S3 URL
    const s3Url = `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/${s3Key}`;

    // Save to database with session_id
    db.run(
      `INSERT INTO answers (username, question, video_filename, domain, subject_name, session_id, timestamp) VALUES (?,?,?,?,?,?,?)`,
      [
        username,
        question,
        s3Key,
        domain,
        subjectName,
        currentSessionId,
        Date.now()
      ],
      function (err) {
        if (err) {
          console.error("❌ Database insert error:", err);
          return res.status(500).json({ error: "Failed to save to database: " + err.message });
        }

        console.log("✅ Record saved to database, ID:", this.lastID);

        res.json({
          success: true,
          message: "Video uploaded successfully",
          username: username,
          domain: domain,
          subject: subjectName,
          sessionId: currentSessionId,
          question: question,
          filename: filename,
          s3Key: s3Key,
          s3Url: s3Url,
          timestamp: new Date().toISOString(),
          recordId: this.lastID
        });
      }
    );

  } catch (error) {
    console.error("❌ Upload error:", error);
    res.status(500).json({ error: "Upload failed: " + error.message });
  }
});

/* ================= TEST UPLOAD (No session required) ================= */
app.post("/upload-test", uploadMemory.single("video"), async (req, res) => {
  console.log("🧪 Test upload without session");

  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }

  const { question, domain, sessionId } = req.body;

  if (!domain) {
    return res.status(400).json({ error: "Domain is required" });
  }

  const subjectName = extractSubjectName(domain);
  const currentSessionId = sessionId || `TestSession_${Date.now()}`;
  const username = 'testuser';

  // Use session folder structure for test uploads too
  const s3Key = `InterviewAns/${username}/${subjectName}/${currentSessionId}/test_question_${question || 1}_${Date.now()}.webm`;

  try {
    const command = new PutObjectCommand({
      Bucket: process.env.AWS_BUCKET_NAME,
      Key: s3Key,
      Body: req.file.buffer,
      ContentType: req.file.mimetype
    });

    await s3.send(command);
    const s3Url = `https://${process.env.AWS_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/${s3Key}`;

    res.json({
      success: true,
      message: "Test upload successful",
      subject: subjectName,
      sessionId: currentSessionId,
      question: question || 1,
      filename: s3Key.split('/').pop(),
      s3Key: s3Key,
      s3Url: s3Url
    });
  } catch (error) {
    console.error("❌ Test upload error:", error);
    res.status(500).json({ error: "Test upload failed: " + error.message });
  }
});

/* ================= GET ALL ANSWERS ================= */
app.get("/get-answers", (req, res) => {
  db.all("SELECT * FROM answers ORDER BY timestamp DESC", (err, rows) => {
    if (err) {
      console.error("❌ Error fetching answers:", err);
      return res.status(500).json({ error: "Database error" });
    }

    console.log(`📊 Found ${rows.length} answers in database`);
    res.json(rows);
  });
});

/* ================= GET USER ANSWERS ================= */
app.get("/user-answers", (req, res) => {
  if (!req.session.loggedIn) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  db.all(
    "SELECT * FROM answers WHERE username = ? ORDER BY timestamp DESC",
    [req.session.username],
    (err, rows) => {
      if (err) {
        console.error("❌ Error fetching user answers:", err);
        return res.status(500).json({ error: "Database error" });
      }

      console.log(`📊 Found ${rows.length} answers for user ${req.session.username}`);
      res.json(rows);
    }
  );
});

/* ================= GET ANSWERS BY SESSION ================= */
app.get("/session-answers/:sessionId", (req, res) => {
  if (!req.session.loggedIn) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const sessionId = req.params.sessionId;

  db.all(
    "SELECT * FROM answers WHERE username = ? AND session_id = ? ORDER BY question ASC",
    [req.session.username, sessionId],
    (err, rows) => {
      if (err) {
        console.error("❌ Error fetching session answers:", err);
        return res.status(500).json({ error: "Database error" });
      }

      console.log(`📊 Found ${rows.length} answers for session ${sessionId}`);
      res.json(rows);
    }
  );
});

/* ================= GET USER SESSIONS ================= */
app.get("/user-sessions", (req, res) => {
  if (!req.session.loggedIn) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  db.all(
    `SELECT DISTINCT session_id, domain, subject_name, COUNT(*) as question_count, 
            MAX(timestamp) as last_activity
     FROM answers 
     WHERE username = ? 
     GROUP BY session_id 
     ORDER BY last_activity DESC`,
    [req.session.username],
    (err, rows) => {
      if (err) {
        console.error("❌ Error fetching user sessions:", err);
        return res.status(500).json({ error: "Database error" });
      }

      console.log(`📊 Found ${rows.length} sessions for user ${req.session.username}`);
      res.json(rows);
    }
  );
});

/* ================= GENERATE REPORT ================= */
app.post("/generate-report", async (req, res) => {
  console.log("📊 Generate report request received");

  if (!req.session.loggedIn) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { videoUrl, questionId, domain, sessionId } = req.body;
  const username = req.session.username || "User";

  console.log(`👤 Generating integrated report for: ${username}`);
  console.log(`📹 Request details:`, {
    videoUrl: videoUrl,
    questionId: questionId,
    domain: domain,
    sessionId: sessionId
  });

  // Extract S3 key from videoUrl if it's an S3 URL
  let s3Key = null;

  if (videoUrl && typeof videoUrl === 'string') {
    try {
      const cleanUrl = videoUrl.trim();

      if (cleanUrl.includes('amazonaws.com') && cleanUrl.includes('s3')) {
        try {
          const url = new URL(cleanUrl);
          s3Key = url.pathname.substring(1);
          console.log(`🔍 Extracted S3 key from URL: ${s3Key}`);
        } catch (e) {
          const parts = cleanUrl.split('.amazonaws.com/');
          if (parts.length > 1) {
            s3Key = parts[1];
            console.log(`🔍 Extracted S3 key via split: ${s3Key}`);
          }
        }
      } else if (cleanUrl.startsWith('InterviewAns/')) {
        s3Key = cleanUrl;
        console.log(`🔍 Using provided S3 key: ${s3Key}`);
      }
    } catch (error) {
      console.error(`❌ Error parsing video URL: ${error.message}`);
    }
  }

  // If no S3 key found, try to get latest video for this user
  if (!s3Key) {
    console.log(`🔍 No S3 key provided, trying to find video...`);
    let query = `SELECT video_filename FROM answers WHERE username = ?`;
    let params = [username];

    if (sessionId) {
      query += ` AND session_id = ? ORDER BY timestamp DESC LIMIT 1`;
      params.push(sessionId);
    } else if (domain) {
      query += ` AND domain = ? ORDER BY timestamp DESC LIMIT 1`;
      params.push(domain);
    } else {
      query += ` ORDER BY timestamp DESC LIMIT 1`;
    }

    try {
      const latestVideo = await new Promise((resolve, reject) => {
        db.get(query, params, (err, row) => {
          if (err) reject(err);
          else resolve(row);
        });
      });

      if (latestVideo && latestVideo.video_filename) {
        s3Key = latestVideo.video_filename;
        console.log(`✅ Found latest video S3 key: ${s3Key}`);
      }
    } catch (error) {
      console.error(`❌ Error finding latest video: ${error.message}`);
    }
  }

  if (!s3Key) {
    return res.status(400).json({
      error: "No analysis target found",
      details: "Could not identify a valid video (S3 Key) for analysis",
      suggestion: "Please upload a video or provide a valid video URL",
      received: { videoUrl, domain, questionId, sessionId }
    });
  }

  db.get(
    "SELECT email FROM users WHERE username = ?",
    [username],
    async (err, userRow) => {
      if (err) {
        console.error("❌ Error fetching user email:", err);
      }

      const email = userRow ? userRow.email : `${username}@example.com`;
      console.log(`📧 Using email: ${email}`);

      const scriptPath = path.join(__dirname, "integrated_analysis_report.py");
      if (!fs.existsSync(scriptPath)) {
        console.error(`❌ Python script not found: ${scriptPath}`);
        return res.status(500).json({
          error: "Analysis script not found",
          details: `Could not find integrated_analysis_report.py in backend directory`,
          suggestion: "Make sure the Python script is in the same directory as server.js"
        });
      }

      console.log(`✅ Python script found at: ${scriptPath}`);

      // ========== UPDATED SECTION ==========
      // Build args array for S3 analysis
      const args = [];
      console.log(`🎯 Found S3 video: ${s3Key}`);

      // Extract username, subject, and session from S3 key
      const s3KeyParts = s3Key.split('/');
      let subjectFromKey = "Python";
      let sessionFromKey = "";

      if (s3KeyParts.length >= 4) {
        // S3 key format: InterviewAns/{username}/{subject}/{session}/{filename}
        const usernameFromKey = s3KeyParts[1]; // Should match logged-in user
        subjectFromKey = s3KeyParts[2] || "Python";
        sessionFromKey = s3KeyParts[3] || "";
        
        console.log(`📁 Parsed S3 key: User=${usernameFromKey}, Subject=${subjectFromKey}, Session=${sessionFromKey}`);
      }

      // Pass essential arguments to Python script
      // The Python script will automatically find the latest video
      args.push('--username', username);
      args.push('--subject', subjectFromKey);
      
      // Optional: pass specific S3 key if you want to analyze a specific video
      // args.push('--s3-key', s3Key);
      
      // Add email and session if available
      if (email) {
        args.push('--email', email);
      }
      
      if (sessionFromKey) {
        args.push('--session', sessionFromKey);
      }

      console.log(`🧠 Executing Python script with args:`, args);
      // ========== END UPDATED SECTION ==========

      const options = {
        mode: 'text',
        pythonOptions: ['-u'],
        scriptPath: __dirname,
        args: args,
        pythonPath: 'python3',
        env: {
          ...process.env,
          AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY,
          AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_KEY,
          AWS_REGION: process.env.AWS_REGION,
          AWS_BUCKET_NAME: process.env.AWS_BUCKET_NAME,
          PYTHONPATH: __dirname  // Add current directory to Python path
        }
      };

      try {
        const messages = await PythonShell.run("integrated_analysis_report.py", options);
        console.log('✅ Python script execution completed');

        let output = '';
        console.log('📋 Python script output:');
        messages.forEach((msg, index) => {
          console.log(`  [${index}] ${msg}`);
          output += msg + '\n';
        });

        let pdfPath = null;
        let jsonResult = null;

        const jsonStartMarker = "-----JSON_OUTPUT_START-----";
        const jsonEndMarker = "-----JSON_OUTPUT_END-----";

        const startIndex = output.indexOf(jsonStartMarker);
        const endIndex = output.indexOf(jsonEndMarker);

        if (startIndex !== -1 && endIndex !== -1) {
          try {
            const jsonStr = output.substring(startIndex + jsonStartMarker.length, endIndex).trim();
            jsonResult = JSON.parse(jsonStr);
            console.log("📊 Parsed Python JSON output:", jsonResult);

            if (jsonResult.status === 'success' && jsonResult.pdf_path) {
              pdfPath = jsonResult.pdf_path;
              console.log(`✅ Found PDF path from JSON: ${pdfPath}`);
            } else if (jsonResult.status === 'error') {
              console.error(`❌ Python reported error: ${jsonResult.error}`);
            }
          } catch (e) {
            console.error("❌ Failed to parse Python JSON output:", e);
          }
        }

        if (!pdfPath) {
          console.log("⚠️ JSON parsing failed or not found, falling back to regex patterns");
          const patterns = [
            /Report generated: (.+\.pdf)/i,
            /PDF saved at: (.+\.pdf)/i,
            /Generated report: (.+\.pdf)/i,
            /Report saved: (.+\.pdf)/i,
            /Report path: (.+\.pdf)/i,
            /✅ Report generated successfully: (.+\.pdf)/i
          ];

          for (const pattern of patterns) {
            const match = output.match(pattern);
            if (match && match[1]) {
              pdfPath = match[1].trim();
              console.log(`📄 Found PDF path using pattern: ${pdfPath}`);
              break;
            }
          }
        }

        if (!pdfPath) {
          const lines = output.split('\n');
          for (const line of lines) {
            if (line.includes('.pdf')) {
              const words = line.split(/\s+/);
              for (const word of words) {
                if (word.includes('.pdf')) {
                  pdfPath = word.replace(/['"`]/g, '').trim();
                  console.log(`📄 Found PDF in line: ${pdfPath}`);
                  break;
                }
              }
              if (pdfPath) break;
            }
          }
        }

        if (!pdfPath) {
          console.log(`🔍 Searching for PDF files in professional_reports...`);
          try {
            const reportsDir = path.join(__dirname, 'professional_reports');

            if (fs.existsSync(reportsDir)) {
              const files = fs.readdirSync(reportsDir);
              const pdfFiles = files.filter(f => f.endsWith('.pdf'));
              console.log(`🔍 Found PDF files in professional_reports: ${pdfFiles.join(', ')}`);

              if (pdfFiles.length > 0) {
                pdfFiles.sort((a, b) => {
                  const statA = fs.statSync(path.join(reportsDir, a));
                  const statB = fs.statSync(path.join(reportsDir, b));
                  return statB.mtimeMs - statA.mtimeMs;
                });

                pdfPath = path.join(reportsDir, pdfFiles[0]);
                console.log(`📄 Using most recent PDF from professional_reports: ${pdfPath}`);
              }
            }
          } catch (dirErr) {
            console.error("❌ Error reading professional_reports directory:", dirErr);
          }
        }

        if (!pdfPath) {
          console.log(`🔍 Searching for PDF files in ${__dirname}...`);
          try {
            const files = fs.readdirSync(__dirname);
            const pdfFiles = files.filter(f => f.endsWith('.pdf'));
            console.log(`🔍 Found PDF files: ${pdfFiles.join(', ')}`);

            if (pdfFiles.length > 0) {
              pdfFiles.sort((a, b) => {
                const statA = fs.statSync(path.join(__dirname, a));
                const statB = fs.statSync(path.join(__dirname, b));
                return statB.mtimeMs - statA.mtimeMs;
              });

              pdfPath = path.join(__dirname, pdfFiles[0]);
              console.log(`📄 Using most recent PDF: ${pdfPath}`);
            }
          } catch (dirErr) {
            console.error("❌ Error reading directory:", dirErr);
          }
        }

        if (pdfPath && fs.existsSync(pdfPath)) {
          const stat = fs.statSync(pdfPath);
          console.log(`📦 PDF file found: ${pdfPath} (${stat.size} bytes)`);

          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Length', stat.size);
          res.setHeader('Content-Disposition', `attachment; filename="interview_report_${username}.pdf"`);

          const fileStream = fs.createReadStream(pdfPath);
          fileStream.pipe(res);

          fileStream.on('end', () => {
            console.log(`✅ PDF sent successfully: ${pdfPath}`);
          });

        } else {
          console.error("❌ Could not find or access PDF file");
          if (pdfPath) {
            console.error(`   Attempted path: ${pdfPath}`);
          }

          res.status(500).json({
            error: "PDF generation failed",
            details: "Could not find generated PDF file",
            pythonOutput: output,
            suggestion: "Check Python script execution and ensure reportlab is installed"
          });
        }
      } catch (pythonError) {
        console.error("❌ Python script execution failed:");
        console.error("   Error message:", pythonError.message);

        if (pythonError.traceback) {
          console.error("   Traceback:", pythonError.traceback);
        }

        let errorMessage = "Python script execution failed";
        let details = pythonError.message;
        let suggestion = "Check Python installation and dependencies";

        if (pythonError.message.includes("ENOENT") || pythonError.message.includes("spawn python3 ENOENT")) {
          errorMessage = "Python 3 not found";
          details = "Python 3 is not installed or not in PATH";
          suggestion = "Install Python 3 and make sure it's in your system PATH";
        } else if (pythonError.message.includes("ModuleNotFoundError")) {
          errorMessage = "Python dependencies missing";
          const missingModule = pythonError.message.match(/ModuleNotFoundError: No module named '(\w+)'/);
          if (missingModule) {
            details = `Missing Python module: ${missingModule[1]}`;
            suggestion = `Run: pip3 install ${missingModule[1]}`;
          }
        }

        res.status(500).json({
          error: errorMessage,
          details: details,
          suggestion: suggestion,
          pythonVersion: "Required: Python 3.7+ with reportlab, matplotlib, numpy"
        });
      }
    }
  );
});

/* ================= TEST ENDPOINT ================= */
app.get("/test", (req, res) => {
  res.json({
    status: "✅ Server is running",
    session: req.session,
    timestamp: new Date().toISOString()
  });
});

/* ================= DEBUG DOMAIN EXTRACTION ================= */
app.get("/test-extract/:domain", (req, res) => {
  const domain = req.params.domain;
  const subjectName = extractSubjectName(domain);

  res.json({
    domain: domain,
    subjectName: subjectName,
    explanation: `Extracted "${subjectName}" from "${domain}"`
  });
});

/* ================= TEST PYTHON SCRIPT ENDPOINT ================= */
app.get("/test-python", async (req, res) => {
  console.log("🧪 Testing Python environment...");

  try {
    const messages = await PythonShell.run('test_python.py', {
      mode: 'text',
      pythonPath: 'python3',
      scriptPath: __dirname,
      args: []
    });

    res.json({
      success: true,
      message: "Python test successful",
      output: messages.join('\n')
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: "Python test failed",
      details: error.message,
      suggestion: "Make sure Python 3 is installed and in PATH"
    });
  }
});

/* ================= CREATE TEST PYTHON SCRIPT ================= */
const testScriptPath = path.join(__dirname, "test_python.py");
if (!fs.existsSync(testScriptPath)) {
  const testScriptContent = `#!/usr/bin/env python3
print("✅ Python is working correctly!")
print(f"Python version: {__import__('sys').version}")
print(f"Current directory: {__import__('os').getcwd()}")
try:
    import reportlab
    print("✅ reportlab is installed")
except ImportError:
    print("❌ reportlab is NOT installed")
try:
    import matplotlib
    print("✅ matplotlib is installed")
except ImportError:
    print("❌ matplotlib is NOT installed")
try:
    import numpy
    print("✅ numpy is installed")
except ImportError:
    print("❌ numpy is NOT installed")
print("✅ All basic checks completed!")`;

  fs.writeFileSync(testScriptPath, testScriptContent);
  console.log("📝 Created test_python.py script");
}

/* ================= START ================= */
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log("🚀 Server running on http://localhost:" + PORT);
  console.log("🔍 Test endpoints:");
  console.log("  - http://localhost:5000/test");
  console.log("  - http://localhost:5000/test-python (check Python environment)");
  console.log("  - http://localhost:5000/test-extract/1_Python");
  console.log("📤 Upload endpoint:");
  console.log("  - POST http://localhost:5000/upload-answer");
  console.log("📊 Report Generation endpoint:");
  console.log("  - POST http://localhost:5000/generate-report");
  console.log("📁 Session Management endpoints:");
  console.log("  - GET http://localhost:5000/user-sessions");
  console.log("  - GET http://localhost:5000/session-answers/{sessionId}");
  console.log("📋 Important: Make sure integrated_analysis_report.py is in the backend directory");
}); 