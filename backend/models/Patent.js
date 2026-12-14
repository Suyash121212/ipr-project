const mongoose = require("mongoose");
const Counter = require("../models/counterModel");

// ──────────────────────────────────────────────
// File metadata sub-schema
// New uploads use s3Key + s3Bucket (S3 storage).
// filePath is kept for backward-compatibility with
// any records that were saved to local disk before migration.
// ──────────────────────────────────────────────
const documentSchema = new mongoose.Schema({
  fileName: {
    type: String,
    required: true,
  },
  originalName: {
    type: String,
  },
  // S3 storage fields (new)
  s3Key: {
    type: String,       // e.g. "patents/1234567890-myfile.pdf"
    default: null,
  },
  s3Bucket: {
    type: String,       // e.g. "ipr-docs"
    default: null,
  },
  // Local-disk path — kept for records created before S3 migration
  filePath: {
    type: String,
    default: null,
  },
  mimetype: {
    type: String,
  },
  size: {
    type: Number,
  },
  uploadDate: {
    type: Date,
    default: Date.now,
  },
});

const patentSchema = new mongoose.Schema(
  {
    clerkUserId: {
      type: String,
      required: true,
    },
    inventionTitle: {
      type: String,
      required: true,
    },
    inventorName: {
      type: String,
      required: true,
    },
    applicantName: {
      type: String,
      required: true,
    },
    technicalDescription: {
      type: String,
      required: true,
    },
    address: {
      type: String,
      required: true,
    },

    // Admin sets this (1–6) to control user's progress timeline
    currentStage: {
      type: Number,
      default: 1,
      min: 1,
      max: 6,
    },

    email: { type: String },
    phone: { type: String },

    technicalDrawings: [documentSchema],
    supportingDocuments: [documentSchema],

    // Tracks which step the filing wizard is on (1, 2, 3)
    currentStep: {
      type: Number,
      default: 1,
    },

    status: {
      type: String,
      enum: [
        "draft",
        "submitted",
        "applied",
        "under-review",
        "under-examination",
        "pending",
        "published",
        "objection",
        "granted",
        "approved",
        "renewal",
        "rejected",
        "cancelled",
        "expired",
      ],
      default: "draft",
    },

    applicationNumber: {
      type: String,
      unique: true,
    },
    filingDate: {
      type: Date,
      default: Date.now,
    },
    priorityDate: {
      type: Date,
    },
    completedDocuments: [{ type: Number }],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false,
    },
    additionalApplicants: [
      {
        name: String,
        email: String,
        phone: String,
        address: String,
      },
    ],

    // ── Soft delete ──────────────────────────────
    isDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: String, // "ADMIN" or clerkUserId
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Auto-generate application number only when status changes to 'submitted'
patentSchema.pre("save", async function () {
  if (this.isNew && !this.applicationNumber) {
    const year = new Date().getFullYear();

    const counter = await Counter.findOneAndUpdate(
      { name: `patent_${year}` },
      { $inc: { seq: 1 } },
      { returnDocument: "after", upsert: true }
    );

    this.applicationNumber = `PAT-${year}-${counter.seq
      .toString()
      .padStart(5, "0")}`;
  }
});

module.exports = mongoose.model("Patent", patentSchema);
