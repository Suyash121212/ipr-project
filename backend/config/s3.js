/**
 * config/s3.js
 *
 * S3 client singleton + three helpers used everywhere in the app:
 *
 *   uploadToS3(buffer, originalName, folder, mimetype)
 *     → uploads the file, returns the file-meta object to store in MongoDB
 *
 *   getPresignedUrl(s3Key, expiresInSeconds = 900)
 *     → returns a time-limited (default 15 min) URL the browser can use
 *       to download the file directly from S3
 *
 *   deleteFromS3(s3Key)
 *     → removes the object from the bucket (used on hard-delete)
 */

const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const path = require("path");

// ─── Client (singleton) ───────────────────────────────────────────────────────

const s3 = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId:     process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const BUCKET = process.env.AWS_S3_BUCKET_NAME;

// ─── Upload ───────────────────────────────────────────────────────────────────

/**
 * Upload a file buffer to S3.
 *
 * @param {Buffer}  buffer        - file contents (from multer memoryStorage)
 * @param {string}  originalName  - original filename from the user
 * @param {string}  folder        - S3 "folder" prefix, e.g. "patents"
 * @param {string}  mimetype      - MIME type, e.g. "application/pdf"
 * @returns {Promise<Object>}     - file-meta object ready to push into a Mongoose array
 */
async function uploadToS3(buffer, originalName, folder, mimetype) {
  const ext      = path.extname(originalName);
  const baseName = path
    .basename(originalName, ext)
    .replace(/[^a-zA-Z0-9_\-]/g, "_")
    .slice(0, 80);

  const fileName = `${Date.now()}-${baseName}${ext}`;
  const s3Key    = `${folder}/${fileName}`;

  await s3.send(
    new PutObjectCommand({
      Bucket:      BUCKET,
      Key:         s3Key,
      Body:        buffer,
      ContentType: mimetype,
      // No ACL — bucket is private; access is via pre-signed URLs only
    })
  );

  return {
    fileName,
    originalName,
    s3Key,
    s3Bucket: BUCKET,
    mimetype,
    size: buffer.length,
    uploadDate: new Date(),
  };
}

// ─── Pre-signed download URL ──────────────────────────────────────────────────

/**
 * Generate a pre-signed GET URL valid for `expiresIn` seconds.
 * Default: 900 s (15 minutes).
 *
 * @param {string} s3Key
 * @param {number} [expiresIn=900]
 * @returns {Promise<string>}
 */
async function getPresignedUrl(s3Key, expiresIn = 900) {
  const command = new GetObjectCommand({ Bucket: BUCKET, Key: s3Key });
  return getSignedUrl(s3, command, { expiresIn });
}

// ─── Delete ───────────────────────────────────────────────────────────────────

/**
 * Delete an object from the bucket.
 * Safe to call even if the key doesn't exist (S3 returns 204 either way).
 *
 * @param {string} s3Key
 * @returns {Promise<void>}
 */
async function deleteFromS3(s3Key) {
  if (!s3Key) return;
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: s3Key }));
}

// ─── Exports ──────────────────────────────────────────────────────────────────

module.exports = { s3, BUCKET, uploadToS3, getPresignedUrl, deleteFromS3 };
