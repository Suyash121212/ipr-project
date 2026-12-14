/**
 * fileController.js
 *
 * Secure file access endpoints — now backed by S3.
 *
 * Both endpoints look up the file record in MongoDB, verify ownership,
 * then return a 15-minute pre-signed S3 URL.  The browser fetches the
 * file directly from S3 — the Express server never streams the bytes.
 *
 * Legacy local-disk files (uploaded before the S3 migration) are still
 * served the old way (res.download / res.sendFile) so nothing breaks.
 *
 * Routes registered in routes/files.js:
 *   GET /api/files/download/:fileId   → { success, url, fileName }
 *   GET /api/files/view/:fileId       → { success, url, fileName }
 */

const path = require("path");
const fs   = require("fs");
const Patent        = require("../models/Patent");
const Copyright     = require("../models/Copyright");
const Consultation  = require("../models/Consultation");
const Communication = require("../models/Communication");
const { getPresignedUrl } = require("../config/s3");

// ──────────────────────────────────────────────
// findFileRecord — search all models for a file subdoc
// ──────────────────────────────────────────────

async function findFileRecord(fileId) {
  // ── Patent ──
  const patent = await Patent.findOne({
    $or: [
      { "technicalDrawings._id":   fileId },
      { "supportingDocuments._id": fileId },
    ],
  }).lean();

  if (patent) {
    const file =
      (patent.technicalDrawings  || []).find((f) => f._id.toString() === fileId) ||
      (patent.supportingDocuments || []).find((f) => f._id.toString() === fileId);
    return { file, ownerClerkUserId: patent.clerkUserId };
  }

  // ── Copyright ──
  const copyright = await Copyright.findOne({ "files._id": fileId }).lean();
  if (copyright) {
    const file = (copyright.files || []).find((f) => f._id.toString() === fileId);
    return { file, ownerClerkUserId: copyright.clerkUserId };
  }

  // ── Consultation ──
  const consultation = await Consultation.findOne({ "uploadedFiles._id": fileId }).lean();
  if (consultation) {
    const raw = (consultation.uploadedFiles || []).find((f) => f._id.toString() === fileId);
    if (raw) {
      // Normalise field names (Consultation uses fileSize/mimeType)
      const file = {
        ...raw,
        size:         raw.size     || raw.fileSize,
        mimetype:     raw.mimetype || raw.mimeType,
        originalName: raw.originalName || raw.fileName,
      };
      return { file, ownerClerkUserId: consultation.clerkUserId };
    }
  }

  // ── Communication attachment ──
  const comm = await Communication.findOne({ "attachments._id": fileId }).lean();
  if (comm) {
    const file = (comm.attachments || []).find((f) => f._id.toString() === fileId);
    if (file) return { file, ownerClerkUserId: comm.clerkUserId };
  }

  return null;
}

// ──────────────────────────────────────────────
// Identity helper
// ──────────────────────────────────────────────

function getCallerIdentity(req) {
  const clerkUserId =
    req.query.clerkUserId || req.headers["x-clerk-user-id"] || null;
  const isAdmin =
    req.query.isAdmin === "true" || req.headers["x-is-admin"] === "true" || false;
  return { clerkUserId, isAdmin };
}

// ──────────────────────────────────────────────
// Legacy local-disk fallback
// Kept for files uploaded before S3 migration.
// ──────────────────────────────────────────────

function legacyAbsolutePath(filePath) {
  const safe     = filePath.replace(/^[/\\]+/, "").replace(/\.\./g, "");
  const absolute = path.resolve(path.join(__dirname, "..", safe));
  // Basic traversal guard — must stay inside the backend folder
  const backendRoot = path.resolve(path.join(__dirname, ".."));
  if (!absolute.startsWith(backendRoot)) return null;
  return absolute;
}

// ──────────────────────────────────────────────
// Shared core — used by both download and view
// ──────────────────────────────────────────────

async function resolveFileAccess(req, res) {
  const { fileId } = req.params;

  if (!fileId || fileId.length < 10) {
    res.status(400).json({ success: false, message: "Invalid file ID" });
    return null;
  }

  const result = await findFileRecord(fileId);
  if (!result?.file) {
    res.status(404).json({ success: false, message: "File not found" });
    return null;
  }

  const { file, ownerClerkUserId } = result;
  const { clerkUserId, isAdmin }   = getCallerIdentity(req);

  if (!isAdmin && clerkUserId && clerkUserId !== ownerClerkUserId) {
    res.status(403).json({ success: false, message: "Access denied" });
    return null;
  }

  return file;
}

// ──────────────────────────────────────────────
// GET /api/files/download/:fileId
// ──────────────────────────────────────────────

const downloadFile = async (req, res) => {
  try {
    const file = await resolveFileAccess(req, res);
    if (!file) return; // response already sent

    const originalName = file.originalName || file.fileName || "download";

    // ── S3 file ──
    if (file.s3Key) {
      const url = await getPresignedUrl(file.s3Key, 900); // 15 min
      return res.json({ success: true, url, fileName: originalName });
    }

    // ── Legacy local file ──
    const filePath = file.filePath;
    if (!filePath) {
      return res.status(404).json({ success: false, message: "File path not recorded" });
    }
    const absolute = legacyAbsolutePath(filePath);
    if (!absolute || !fs.existsSync(absolute)) {
      return res.status(404).json({ success: false, message: "File not found on disk" });
    }
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${encodeURIComponent(originalName)}"`
    );
    return res.download(absolute, originalName);
  } catch (error) {
    console.error("File download error:", error);
    return res.status(500).json({ success: false, message: "Failed to download file" });
  }
};

// ──────────────────────────────────────────────
// GET /api/files/view/:fileId
// ──────────────────────────────────────────────

const viewFile = async (req, res) => {
  try {
    const file = await resolveFileAccess(req, res);
    if (!file) return; // response already sent

    const originalName = file.originalName || file.fileName || "file";

    // ── S3 file — return a pre-signed URL for inline viewing ──
    if (file.s3Key) {
      const url = await getPresignedUrl(file.s3Key, 900);
      return res.json({ success: true, url, fileName: originalName });
    }

    // ── Legacy local file ──
    const filePath = file.filePath;
    if (!filePath) {
      return res.status(404).json({ success: false, message: "File path not recorded" });
    }
    const absolute = legacyAbsolutePath(filePath);
    if (!absolute || !fs.existsSync(absolute)) {
      return res.status(404).json({ success: false, message: "File not found on disk" });
    }
    return res.sendFile(absolute);
  } catch (error) {
    console.error("File view error:", error);
    return res.status(500).json({ success: false, message: "Failed to view file" });
  }
};

module.exports = { downloadFile, viewFile };
