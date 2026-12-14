/**
 * middleware/upload.js
 *
 * Multer is configured with memoryStorage — files land in req.file.buffer
 * instead of being written to disk.  Each controller then calls
 * uploadToS3() from config/s3.js to stream the buffer to S3.
 *
 * Exported multer instances (unchanged names so every route file keeps working):
 *   upload               — generic / temp
 *   uploadPatents        — patents folder
 *   uploadCopyrights     — copyrights folder
 *   uploadCommunications — communications folder
 *   uploadCertificates   — certificates folder
 *
 * Also re-exported for controllers:
 *   handleMulterError    — express error-handler middleware
 *   buildFileMeta        — no longer needed (uploadToS3 returns meta directly),
 *                          kept as a no-op shim so any leftover imports don't crash
 */

const multer = require("multer");

// ─── Allowed MIME types (unchanged) ──────────────────────────────────────────

const ALLOWED_MIMES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/png",
  "image/jpg",
  "image/jpeg",
];

// ─── File filter (unchanged) ──────────────────────────────────────────────────

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIMES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        "Invalid file type. Only PDF, DOC, DOCX, PNG, JPG, JPEG are allowed."
      ),
      false
    );
  }
};

// ─── Memory storage ───────────────────────────────────────────────────────────
// Files are held in RAM (req.file.buffer) until the controller uploads to S3.
// No local disk writes happen at all.

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20 MB

const memStorage = multer.memoryStorage();

function createUploader(maxCount = 10) {
  return multer({
    storage:  memStorage,
    limits:   { fileSize: MAX_FILE_SIZE, files: maxCount },
    fileFilter,
  });
}

// One instance per "folder" — the folder name is only relevant when the
// controller calls uploadToS3(buffer, name, folder, mime).
// All uploaders here use the same memStorage; the folder label is passed
// at upload time, not at multer-config time.

const upload               = createUploader();
const uploadPatents        = createUploader();
const uploadCopyrights     = createUploader();
const uploadCommunications = createUploader();
const uploadCertificates   = createUploader();

// ─── Multer error handler ─────────────────────────────────────────────────────

const handleMulterError = (error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return res
        .status(400)
        .json({ success: false, error: "File too large. Maximum size is 20 MB." });
    }
    return res.status(400).json({ success: false, error: error.message });
  }
  if (error?.message?.startsWith("Invalid file type")) {
    return res.status(400).json({ success: false, error: error.message });
  }
  next(error);
};

// ─── Shim — kept so old imports don't crash ───────────────────────────────────
// Controllers that migrated to uploadToS3() no longer call this.
// Any controller still using it will get back an empty object as a reminder.

function buildFileMeta() {
  console.warn(
    "[upload.js] buildFileMeta() is deprecated — use uploadToS3() from config/s3.js"
  );
  return {};
}

// ─── Exports ──────────────────────────────────────────────────────────────────

module.exports = {
  upload,
  uploadPatents,
  uploadCopyrights,
  uploadCommunications,
  uploadCertificates,
  handleMulterError,
  buildFileMeta,       // shim
};
