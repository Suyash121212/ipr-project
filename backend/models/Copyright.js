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
    type: String,       // e.g. "copyrights/1234567890-myfile.pdf"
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

const applicantSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String },
    phone: { type: String },
    address: { type: String },
  },
  { _id: false }
);

const copyrightSchema = new mongoose.Schema(
  {
    clerkUserId: {
      type: String,
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
    },
    workType: String,
    language: String,
    authorName: String,

    // Primary applicant fields
    applicantName: String,
    applicantEmail: String,
    applicantPhone: String,
    applicantAddress: String,

    // Additional applicants
    additionalApplicants: [applicantSchema],

    description: String,
    publicationDate: Date,
    isPublished: {
      type: Boolean,
      default: false,
    },

    files: [documentSchema],

    currentStep: {
      type: Number,
      default: 1,
    },
    currentStage: {
      type: Number,
      default: 1,
      min: 1,
      max: 6,
    },
    status: {
      type: String,
      enum: [
        "draft",
        "submitted",
        "under-review",
        "under-examination",
        "objection",
        "registered",
        "certificate-issued",
        "rejected",
        "cancelled",
        "expired",
      ],
      default: "draft",
    },
    applicationNumber: {
      type: String,
      unique: true,
      sparse: true,
    },
    filingDate: {
      type: Date,
      default: Date.now,
    },
    payment: {
      amount: Number,
      method: String,
      transactionId: String,
      date: Date,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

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
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

copyrightSchema.pre("save", async function () {
  if (this.isNew && !this.applicationNumber) {
    const year = new Date().getFullYear();
    const counter = await Counter.findOneAndUpdate(
      { name: `copyright_${year}` },
      { $inc: { seq: 1 } },
      { returnDocument: "after", upsert: true }
    );
    this.applicationNumber = `CR-${year}-${counter.seq
      .toString()
      .padStart(5, "0")}`;
  }
});

module.exports = mongoose.model("Copyright", copyrightSchema);
