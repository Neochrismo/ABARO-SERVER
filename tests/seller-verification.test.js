import { testShippingDetails } from './shipping-fixtures.js';
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, unlink, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import request from "supertest";
import sharp from "sharp";
import { createApp } from "../src/app.js";
import { db } from "../src/prisma/db.js";
import { readyCameraFixtures } from "./camera-fixtures.js";
import {
  CONSENT_VERSION,
  listingMonth,
  decryptPrivate,
  encryptPrivate,
} from "../src/lib/seller-verification.js";
import { purgeExpiredVerification } from "../scripts/purge-verification.js";

process.env.VERIFICATION_ENCRYPTION_KEY = randomBytes(32).toString("hex");

test("Lagos listing calendar and authenticated encryption", () => {
  assert.equal(listingMonth(new Date("2026-11-30T22:59:59Z")), "2026-11");
  assert.equal(listingMonth(new Date("2026-11-30T23:00:00Z")), "2026-12");
  const bytes = encryptPrivate(
    Buffer.from("synthetic-private-evidence"),
    "submission:slot",
  );
  assert(!bytes.includes(Buffer.from("synthetic-private-evidence")));
  assert.equal(
    decryptPrivate(bytes, "submission:slot").toString(),
    "synthetic-private-evidence",
  );
  assert.throws(() => decryptPrivate(bytes, "another-submission:slot"));
});

test("private seller verification and atomic listing quota", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "nostra-verification-test-"));
  const previousDir = process.env.VERIFICATION_STORAGE_DIR;
  process.env.VERIFICATION_STORAGE_DIR = directory;
  const app = createApp({
      logger: { error: (error) => console.error(error.message) },
    }),
    users = [],
    products = [];
  const origin = (
    process.env.FRONTEND_ORIGINS || "http://localhost:5173"
  ).split(",")[0];
  async function account(admin = false) {
    const user = await db.orm.public.User.create({
      name: "Synthetic verification fixture",
      email: `verification-${randomUUID()}@example.invalid`,
      emailVerifiedAt: new Date(),
      passwordHash: "not-a-login-hash",
    });
    users.push(user.id);
    await db.orm.public.UserRole.create({
      userId: user.id,
      role: admin ? "ADMIN" : "BUYER",
    });
    const token = randomBytes(32).toString("hex");
    await db.orm.public.RefreshToken.create({
      userId: user.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3600000),
    });
    return { ...user, cookie: `nostra_session=${token}` };
  }
  const call = (user, method, path) =>
    request(app)
      [method](`/api${path}`)
      .set("Origin", origin)
      .set("Cookie", user.cookie);
  const profileInput = (kind = "INDIVIDUAL") => ({
    name: "Synthetic verification fixture",
    kind,
    displayName: "Synthetic farm",
    description: "Temporary test farm, not a real identity.",
    country: "NG",
    state: "Lagos",
    lga: "Ikeja",
  });
  const photo = await sharp({
    create: { width: 128, height: 128, channels: 3, background: "#238548" },
  })
    .jpeg()
    .toBuffer();
  // A six-second generated colour clip with a silent audio track; no personal data.
  const video = await readFile(
    new URL("./fixtures/verification-synthetic.webm", import.meta.url),
  );
  function upload(user, row, slot, bytes = photo, type = "image/jpeg") {
    return call(user, "put", `/seller/verification/${row.id}/evidence/${slot}`)
      .set("Content-Type", "application/octet-stream")
      .set("X-Evidence-Type", type)
      .set("X-Capture-Duration", "6")
      .set("X-Verification-Challenge", row.challenge)
      .send(bytes);
  }
  const submit = (user, row) =>
    call(user, "post", `/seller/verification/${row.id}/submit`).send({
      nationalIdentityNumber: "12345678901",
      consentVersion: CONSENT_VERSION,
    });
  let seller, other, admin, business, profile, row, catalogue;
  try {
    seller = await account();
    other = await account();
    admin = await account(true);
    business = await account();
    profile = (
      await call(seller, "post", "/seller/profile")
        .send(profileInput())
        .expect(201)
    ).body.data.profile;
    await call(business, "post", "/seller/profile")
      .send(profileInput("BUSINESS"))
      .expect(201);
    catalogue = await db.orm.public.CatalogueProduct.where({
      slug: "food-crops-cereals-maize",
    })
      .include("subcategory")
      .first();
    async function product(user) {
      const res = await call(user, "post", "/seller/products")
        .send({
          clientDraftId: randomUUID(),
          categoryId: catalogue.subcategory.categoryId,
          subcategoryId: catalogue.subcategoryId,
          catalogueProductId: catalogue.id,
          title: "Synthetic maize fixture",
          description: "Temporary verification quota test listing.",
          price: "100",
          currency: "NGN",
          shippingDetails: testShippingDetails, unit: "KG",
          stockQuantity: "100000",
          minOrderQuantity: "1",
          originCountry: "NG",
          status: "DRAFT",
        })
        .expect(201);
      products.push(res.body.data.id);
      return res.body.data;
    }
    await t.test(
      "unauthenticated and wrong-origin requests cannot access verification",
      async () => {
        await request(app).get("/api/seller/verification").expect(401);
        await request(app)
          .post("/api/seller/verification")
          .set("Cookie", seller.cookie)
          .send({})
          .expect(403);
        await call(
          other,
          "get",
          "/admin/verification/profiles/" + profile.id,
        ).expect(403);
      },
    );
    await t.test(
      "drafts remain possible but unverified seller cannot submit",
      async () => {
        const item = await product(seller);
        await readyCameraFixtures(db, item.id, seller.id);
        const eligibility = await call(
          seller,
          "get",
          `/seller/verification/eligibility?subcategoryId=${catalogue.subcategoryId}`,
        ).expect(200);
        assert.equal(eligibility.body.data.allowed, false);
        const res = await call(
          seller,
          "patch",
          `/seller/products/${item.id}/status`,
        )
          .send({ status: "ACTIVE" })
          .expect(403);
        assert.equal(res.body.error.code, "SELLER_VERIFICATION_REQUIRED");
        await call(admin, "patch", `/admin/sellers/${profile.id}`)
          .send({
            verificationStatus: "VERIFIED",
            expectedUpdatedAt: profile.updatedAt,
            note: "Must not bypass evidence.",
          })
          .expect(409);
        row = (
          await call(seller, "post", "/seller/verification")
            .send({})
            .expect(201)
        ).body.data;
        const retry = await call(seller, "post", "/seller/verification")
          .send({})
          .expect(201);
        assert.equal(retry.body.data.id, row.id);
      },
    );
    await t.test(
      "unsupported countries are explicit and changed shop details require a new evidence snapshot",
      async () => {
        await call(other, "post", "/seller/profile")
          .send({ ...profileInput(), country: "GH" })
          .expect(201);
        const unsupported = await call(other, "post", "/seller/verification")
          .send({})
          .expect(400);
        assert.equal(unsupported.body.error.code, "COUNTRY_NOT_SUPPORTED");
        const previous = row.id;
        await call(seller, "patch", "/seller/profile")
          .send({ ...profileInput(), displayName: "Updated synthetic farm" })
          .expect(200);
        const changed = await call(
          seller,
          "get",
          "/seller/verification",
        ).expect(200);
        assert.equal(changed.body.data.profileChanged, true);
        await upload(seller, row, "identityPhoto").expect(409);
        row = (
          await call(seller, "post", "/seller/verification")
            .send({})
            .expect(201)
        ).body.data;
        assert.notEqual(row.id, previous);
        assert.equal(row.profileSnapshot.displayName, "Updated synthetic farm");
      },
    );
    await t.test(
      "refresh rotates the recording code, preserves documents, and rejects old or expired video codes",
      async () => {
        await upload(seller, row, "identityPhoto").expect(200);
        await upload(seller, row, "selfieVideo", video, "video/webm").expect(
          200,
        );
        const old = row;
        row = (
          await call(seller, "post", `/seller/verification/${row.id}/challenge`)
            .send({ expectedChallenge: old.challenge })
            .expect(200)
        ).body.data;
        assert.notEqual(row.challenge, old.challenge);
        assert(row.evidence.identityPhoto);
        assert(!row.evidence.selfieVideo);
        assert(Date.parse(row.challengeExpiresAt) - Date.now() <= 600000);
        const repeated = (
          await call(seller, "post", `/seller/verification/${row.id}/challenge`)
            .send({ expectedChallenge: old.challenge })
            .expect(200)
        ).body.data;
        assert.equal(repeated.challenge, row.challenge);
        await upload(seller, old, "selfieVideo", video, "video/webm").expect(
          409,
        );
        await db.orm.public.SellerVerificationSubmission.where({
          id: row.id,
        }).update({ challengeExpiresAt: new Date(Date.now() - 1000) });
        await upload(seller, row, "selfieVideo", video, "video/webm").expect(
          409,
        );
        await submit(seller, row).expect(409);
        // Expiry must not prevent saving a document photo.
        await upload(seller, row, "identityPhoto").expect(200);
        row = (
          await call(seller, "post", `/seller/verification/${row.id}/challenge`)
            .send({ expectedChallenge: row.challenge })
            .expect(200)
        ).body.data;
      },
    );
    await t.test(
      "requires all evidence, valid formats, NIN and consent",
      async () => {
        await submit(seller, row).expect(400);
        await upload(other, row, "identityPhoto").expect(404);
        await upload(
          seller,
          row,
          "identityPhoto",
          Buffer.from("invalid"),
          "image/jpeg",
        ).expect(400);
        await upload(seller, row, "businessDocument").expect(400);
        row = (await upload(seller, row, "identityPhoto").expect(200)).body
          .data;
        await submit(seller, row).expect(400);
        row = (
          await upload(seller, row, "selfieVideo", video, "video/webm").expect(
            200,
          )
        ).body.data;
        await call(seller, "post", `/seller/verification/${row.id}/submit`)
          .send({
            nationalIdentityNumber: "123",
            consentVersion: CONSENT_VERSION,
          })
          .expect(400);
        await call(seller, "post", `/seller/verification/${row.id}/submit`)
          .send({
            nationalIdentityNumber: "12345678901",
            consentVersion: "wrong",
          })
          .expect(400);
        row = (await submit(seller, row).expect(200)).body.data;
        assert.equal(
          (await call(seller, "get", "/seller/profile").expect(200)).body.data
            .profile.verificationUnderReview,
          true,
        );
        assert.equal(row.state, "PENDING");
        assert.equal(row.numberLast4, "8901");
        assert(!JSON.stringify(row).includes("12345678901"));
        assert(!("numberCiphertext" in row));
      },
    );
    await t.test(
      "evidence and identity number are encrypted and never public",
      async () => {
        const files = await readdir(directory);
        assert.equal(files.length, 2);
        for (const file of files) {
          const bytes = await readFile(join(directory, file));
          assert(!bytes.equals(photo));
          assert(!bytes.includes(Buffer.from("webm synthetic")));
        }
        const stored = await db.orm.public.SellerVerificationSubmission.where({
          id: row.id,
        }).first();
        assert(stored.numberCiphertext);
        assert(!stored.numberCiphertext.includes("12345678901"));
        const path = `/seller/verification/${row.id}/evidence/identityPhoto`;
        await request(app)
          .get("/api" + path)
          .expect(401);
        await call(other, "get", path).expect(404);
        const owner = await call(seller, "get", path).expect(200);
        assert(owner.headers["cache-control"].includes("no-store"));
        assert(owner.body.equals(photo));
        await call(
          admin,
          "get",
          `/admin/verification/${row.id}/evidence/selfieVideo`,
        )
          .set("Range", "bytes=0-3")
          .expect(206);
        const revealed = await call(
          admin,
          "post",
          `/admin/verification/${row.id}/identity-number`,
        )
          .send({ reason: "Check number against submitted identity." })
          .expect(200);
        assert.equal(revealed.body.data.number, "12345678901");
        const audit = await db.orm.public.AuditLog.where({
          entityId: row.id,
        }).all();
        assert(audit.some((a) => a.action === "VERIFICATION_EVIDENCE_VIEW"));
        assert(audit.some((a) => a.action === "VERIFICATION_NUMBER_VIEW"));
        assert(!JSON.stringify(audit).includes("12345678901"));
      },
    );
    await t.test(
      "pending evidence and shop details are immutable, and self-review is forbidden",
      async () => {
        await upload(seller, row, "identityPhoto").expect(409);
        await call(seller, "patch", "/seller/profile")
          .send(profileInput())
          .expect(409);
        await db.orm.public.UserRole.create({
          userId: seller.id,
          role: "ADMIN",
        });
        await call(
          seller,
          "get",
          `/admin/verification/profiles/${profile.id}`,
        ).expect(403);
        await call(seller, "patch", `/admin/verification/${row.id}`)
          .send({
            decision: "APPROVE",
            note: "Self review must be blocked.",
            expectedUpdatedAt: row.updatedAt,
          })
          .expect(403);
      },
    );
    await t.test(
      "corrections create a fresh submission and admin decisions reject stale versions",
      async () => {
        await call(admin, "patch", `/admin/verification/${row.id}`)
          .send({
            decision: "RETURN",
            note: "Please provide a clearer identity photo.",
            expectedUpdatedAt: "2000-01-01T00:00:00.000Z",
          })
          .expect(409);
        await call(admin, "patch", `/admin/verification/${row.id}`)
          .send({
            decision: "RETURN",
            note: "Please provide a clearer identity photo.",
            expectedUpdatedAt: row.updatedAt,
          })
          .expect(200);
        const old = row.id;
        row = (
          await call(seller, "post", "/seller/verification")
            .send({})
            .expect(201)
        ).body.data;
        assert.notEqual(row.id, old);
        await upload(seller, row, "identityPhoto").expect(200);
        await upload(seller, row, "selfieVideo", video, "video/webm").expect(
          200,
        );
        row = (await submit(seller, row).expect(200)).body.data;
        await call(admin, "patch", `/admin/verification/${row.id}`)
          .send({
            decision: "APPROVE",
            note: "Synthetic identity evidence reviewed for this test.",
            expectedUpdatedAt: row.updatedAt,
          })
          .expect(200);
        const actual = await db.orm.public.SellerProfile.where({
          id: profile.id,
        }).first();
        assert.equal(actual.verificationStatus, "VERIFIED");
        assert.equal(actual.dashboardEnabled, true);
        await call(seller, "get", "/seller/dashboard").expect(200);
        await call(admin, "patch", `/admin/verification/${row.id}`)
          .send({
            decision: "APPROVE",
            note: "Duplicate decision must not pass.",
            expectedUpdatedAt: row.updatedAt,
          })
          .expect(409);
      },
    );
    await t.test(
      "admin controls seller dashboard activation independently of identity approval",
      async () => {
        let p = await db.orm.public.SellerProfile.where({
          id: profile.id,
        }).first();
        const access = (user, enabled, version = p.updatedAt) =>
          call(user, "patch", `/admin/sellers/${p.id}/access`).send({
            dashboardEnabled: enabled,
            expectedUpdatedAt: new Date(version).toISOString(),
            note: "Temporary dashboard access test",
          });
        await access(admin, false).expect(200);
        await call(seller, "get", "/seller/dashboard").expect(403);
        await access(admin, true).expect(409);
        p = await db.orm.public.SellerProfile.where({ id: profile.id }).first();
        await access(admin, true).expect(200);
        await call(seller, "get", "/seller/dashboard").expect(200);
      },
    );
    await t.test(
      "business verification requires business registration evidence",
      async () => {
        let businessRow = (
          await call(business, "post", "/seller/verification")
            .send({})
            .expect(201)
        ).body.data;
        await upload(business, businessRow, "identityPhoto").expect(200);
        await upload(
          business,
          businessRow,
          "selfieVideo",
          video,
          "video/webm",
        ).expect(200);
        await submit(business, businessRow).expect(400);
        await upload(
          business,
          businessRow,
          "businessDocument",
          Buffer.from("%PDF-1.7 synthetic fixture"),
          "application/pdf",
        ).expect(200);
        businessRow = (await submit(business, businessRow).expect(200)).body
          .data;
        await call(admin, "patch", `/admin/verification/${businessRow.id}`)
          .send({
            decision: "APPROVE",
            note: "Synthetic business certificate and identity reviewed.",
            expectedUpdatedAt: businessRow.updatedAt,
          })
          .expect(200);
      },
    );
    await t.test(
      "concurrent fifth and sixth submissions cannot exceed five per subcategory",
      async () => {
        for (let i = 0; i < 4; i++) {
          const item = await product(seller);
          await db.orm.public.ListingQuotaEvent.create({
            profileId: profile.id,
            productId: item.id,
            subcategoryId: catalogue.subcategoryId,
            period: listingMonth(),
          });
        }
        const a = await product(seller),
          b = await product(seller);
        await readyCameraFixtures(db, a.id, seller.id);
        await readyCameraFixtures(db, b.id, seller.id);
        const responses = await Promise.all(
          [a, b].map((item) =>
            call(seller, "patch", `/seller/products/${item.id}/status`).send({
              status: "ACTIVE",
            }),
          ),
        );
        assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
        assert.equal(
          responses.find((r) => r.status === 409).body.error.code,
          "MONTHLY_LISTING_LIMIT",
        );
        const winner = responses.find((r) => r.status === 200).body.data;
        await call(seller, "patch", `/seller/products/${winner.id}/status`)
          .send({ status: "ACTIVE" })
          .expect(200);
        await call(seller, "patch", `/seller/products/${winner.id}/status`)
          .send({ status: "DRAFT" })
          .expect(200);
        await call(seller, "patch", `/seller/products/${winner.id}/status`)
          .send({ status: "ACTIVE" })
          .expect(200);
        await call(seller, "patch", `/seller/products/${winner.id}/status`)
          .send({ status: "ARCHIVED" })
          .expect(200);
        const blocked = await call(
          seller,
          "get",
          `/seller/verification/eligibility?subcategoryId=${catalogue.subcategoryId}`,
        ).expect(200);
        assert.equal(blocked.body.data.allowed, false);
        const existingAllowed = await call(
          seller,
          "get",
          `/seller/verification/eligibility?subcategoryId=${catalogue.subcategoryId}&productId=${winner.id}`,
        ).expect(200);
        assert.equal(existingAllowed.body.data.allowed, true);
        const usage = (
          await call(seller, "get", "/seller/verification").expect(200)
        ).body.data.quota;
        assert.equal(usage.usedBySubcategory[catalogue.subcategoryId], 5);
        const loser = responses.find((r) => r.status === 409);
        assert(loser);
        const counts = await db.orm.public.ListingQuotaEvent.where({
          profileId: profile.id,
        }).aggregate((a) => ({ total: a.count() }));
        assert.equal(counts.total, 5);
        const item = await product(business);
        await readyCameraFixtures(db, item.id, business.id);
        await call(business, "patch", `/seller/products/${item.id}/status`)
          .send({ status: "ACTIVE" })
          .expect(200);
        assert.equal(
          (
            await db.orm.public.ListingQuotaEvent.where({
              productId: item.id,
            }).aggregate((a) => ({ total: a.count() }))
          ).total,
          0,
        );
      },
    );
    await t.test(
      "retention purge removes encrypted files and NIN while retaining the review decision",
      async () => {
        const stored = await db.orm.public.SellerVerificationSubmission.where({
          id: row.id,
        }).first();
        const keys = Object.values(JSON.parse(stored.evidence)).map(
          (file) => file.key,
        );
        await db.orm.public.SellerVerificationSubmission.where({
          id: row.id,
        }).update({ retentionExpiresAt: new Date(Date.now() - 1000) });
        await call(
          admin,
          "get",
          `/admin/verification/${row.id}/evidence/identityPhoto`,
        ).expect(404);
        const result = await purgeExpiredVerification(db, {
          apply: true,
          profileId: profile.id,
        });
        assert(result.purged >= 1);
        const after = await db.orm.public.SellerVerificationSubmission.where({
          id: row.id,
        }).first();
        assert.equal(after.numberCiphertext, null);
        assert.equal(after.evidence, "{}");
        assert.equal(after.state, "APPROVED");
        assert(after.purgedAt);
        const files = await readdir(directory);
        assert(keys.every((key) => !files.includes(`${key}.enc`)));
      },
    );
  } finally {
    await db.transaction(async (tx) => {
      for (const id of users) {
        const profiles = await tx.orm.public.SellerProfile.where({
          sellerId: id,
        })
          .select("id")
          .all();
        for (const p of profiles) {
          const submissions =
            await tx.orm.public.SellerVerificationSubmission.where({
              profileId: p.id,
            })
              .select("id")
              .all();
          for (const submission of submissions)
            await tx.orm.public.AuditLog.where({
              entityId: submission.id,
            }).deleteAll();
          await tx.orm.public.ListingQuotaEvent.where({
            profileId: p.id,
          }).deleteAll();
          await tx.orm.public.SellerVerificationSubmission.where({
            profileId: p.id,
          }).deleteAll();
        }
        await tx.orm.public.ProductMedia.where({
          uploadedById: id,
        }).deleteAll();
        await tx.orm.public.Product.where({ sellerId: id }).deleteAll();
        await tx.orm.public.AuditLog.where({ actorId: id }).deleteAll();
        await tx.orm.public.SellerProfile.where({ sellerId: id }).deleteAll();
        await tx.orm.public.RefreshToken.where({ userId: id }).deleteAll();
        await tx.orm.public.UserRole.where({ userId: id }).deleteAll();
        await tx.orm.public.User.where({ id }).delete();
      }
    });
    for (const file of await readdir(directory))
      await unlink(join(directory, file));
    await rmdir(directory);
    if (previousDir === undefined) delete process.env.VERIFICATION_STORAGE_DIR;
    else process.env.VERIFICATION_STORAGE_DIR = previousDir;
    await db.close();
  }
});
