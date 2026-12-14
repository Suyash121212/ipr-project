/**
 * routes/files.js
 *
 * Secure file serving routes — all files live in S3.
 * Legacy local-disk files are still served for backward compatibility.
 *
 * GET /api/files/download/:fileId   → { success, url, fileName }  pre-signed S3 URL
 * GET /api/files/view/:fileId       → { success, url, fileName }  pre-signed S3 URL
 *
 * GET /api/samples/:filename        → { success, url }  pre-signed URL for sample/template docs
 *   Allowed filenames (whitelist):
 *     patent-format    → samples/Patent_Format_Sample.docx
 *     copyright-format → samples/Copyright_Format_Sample.docx
 */

const express = require("express");
const router = express.Router();
const { downloadFile, viewFile } = require("../controllers/fileController");
const { getPresignedUrl } = require("../config/s3");

// ── User / admin file access ──────────────────────────────────────────────────
router.get("/download/:fileId", downloadFile);
router.get("/view/:fileId",     viewFile);

// ── Sample / template documents ──────────────────────────────────────────────
// Strict whitelist — only these two keys can be requested.
const SAMPLE_FILES = {
  "patent-format":    "samples/Patent_Format_Sample.docx",
  "copyright-format": "samples/Copyright_Format_Sample.docx",
};

router.get("/samples/:filename", async (req, res) => {
  const s3Key = SAMPLE_FILES[req.params.filename];

  if (!s3Key) {
    return res.status(404).json({ success: false, message: "Sample file not found." });
  }

  try {
    // 10-minute link — plenty of time for a direct download trigger
    const url = await getPresignedUrl(s3Key, 600);
    return res.json({ success: true, url });
  } catch (err) {
    console.error("Sample presign error:", err.message);
    return res.status(500).json({ success: false, message: "Could not generate download link." });
  }
});

module.exports = router;
