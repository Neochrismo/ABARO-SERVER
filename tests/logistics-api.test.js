import { testRateCard } from './shipping-fixtures.js';
import { verificationToken } from "../src/lib/email.js";
import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { mkdtemp, readdir, unlink, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { db } from "../src/prisma/db.js";
import { createApp } from "../src/app.js";
import {
  LOGISTICS_CONSENT,
  applicationInput,
  purgeLogisticsEvidence,
} from "../src/lib/logistics.js";
const origin = (process.env.FRONTEND_ORIGINS || "http://localhost:5173").split(
  ",",
)[0];
const details = {
  displayName: "Synthetic logistics company",
  contactName: "Synthetic operator",
  contactPhone: "+2348000000000",
  contactEmail: "synthetic@example.invalid",
  description: "Synthetic local delivery services.",
  country: "NG",
  region: "Lagos",
  city: "Ikeja",
  address: "12 Synthetic Test Road",
};
const area = {rateCard:testRateCard(),
  originCountry: "NG",
  originRegion: "Lagos",
  originCity: "",
  country: "NG",
  region: "Lagos",
  city: "",
  currency: "NGN",
  fee: "500",
  estimatedDaysMin: 1,
  estimatedDaysMax: 3,
};
test("logistics validates scope, coverage, currency, money and duplicate destinations", () => {
  assert(
    applicationInput.safeParse({
      details,
      requestedScope: "LOCAL",
      areas: [area],
    }).success,
  );
  for (const areas of [
    [{ ...area, region: "Ogun" }],
    [{ ...area, country: "GH" }],
    [{ ...area, fee: "-1" }],
    [{ ...area, fee: "1.123" }],
    [{ ...area, city: "Ikeja", region: "" }],
    [area, { ...area, region: " LAGOS " }],
    [{ ...area, estimatedDaysMin: 5 }],
  ])
    assert(
      !applicationInput.safeParse({ details, requestedScope: "LOCAL", areas })
        .success,
    );
  assert(
    !applicationInput.safeParse({
      details,
      requestedScope: "NATIONAL",
      areas: [{ ...area, country: "GH" }],
    }).success,
  );
});
test("independent logistics registration, private evidence, admin activation and expansion", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "nostra-logistics-test-")),
    previousDir = process.env.VERIFICATION_STORAGE_DIR,
    previousKey = process.env.VERIFICATION_ENCRYPTION_KEY;
  process.env.VERIFICATION_STORAGE_DIR = directory;
  process.env.VERIFICATION_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  const app = createApp({ logger: { error: (e) => console.error(e.message) } }),
    users = [];
  let applicant, other, admin, providerId, application, expansion;
  const call = (u, method, path) =>
    request(app)
      [method](`/api${path}`)
      .set("Origin", origin)
      .set("Cookie", u.cookie);
  async function account(role) {
    const row = await db.orm.public.User.create({
      name: "Synthetic logistics fixture",
      email: `logistics-${randomUUID()}@example.invalid`,
      emailVerifiedAt: new Date(),
      passwordHash: "not-a-login-hash",
      primaryWorkspace: "LOGISTICS",
    });
    users.push(row.id);
    if (role) await db.orm.public.UserRole.create({ userId: row.id, role });
    const token = randomBytes(32).toString("hex");
    await db.orm.public.RefreshToken.create({
      userId: row.id,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 3600000),
    });
    return { ...row, cookie: `nostra_session=${token}` };
  }
  const patchReview = (u, row, decision = "APPROVE") =>
    call(u, "patch", `/admin/logistics/applications/${row.id}`).send({
      decision,
      expectedUpdatedAt: row.updatedAt,
      note: "Synthetic documents checked for test approval.",
    });
  const upload = async (row, slot) => {
    const result = await call(
      applicant,
      "put",
      `/logistics/applications/${row.id}/evidence/${slot}`,
    )
      .set("Content-Type", "application/octet-stream")
      .set("X-Evidence-Type", "application/pdf")
      .send(Buffer.from("%PDF-1.7\nSynthetic official document fixture\n%%EOF"))
      .expect(200);
    return result.body.data;
  };
  try {
    applicant = await account();
    other = await account();
    admin = await account("ADMIN");
    await t.test(
      "signup explicitly supports logistics-only and seller-only accounts, buying is opt-in",
      async () => {
        for (const accountType of ["LOGISTICS", "SELLER"]) {
          const signup = {
            name: "Synthetic workspace signup",
            email: `workspace-${randomUUID()}@example.invalid`,
            password: randomBytes(24).toString("hex"),
            termsAgreed: true,
            accountType,
          };
          const registered = await request(app)
            .post("/api/auth/register")
            .set("Origin", origin)
            .send(signup)
            .expect(201);
          users.push(registered.body.data.user.id);
          assert.deepEqual(registered.body.data.user.roles, []);
          assert.equal(registered.body.data.user.primaryWorkspace, accountType);
          const verification = await db.orm.public.EmailVerification.where({
            userId: registered.body.data.user.id,
          }).first();
          await request(app)
            .post("/api/auth/verify-email")
            .set("Origin", origin)
            .send({ token: verificationToken(verification.id) })
            .expect(200);
          const login = await request(app)
            .post("/api/auth/login")
            .set("Origin", origin)
            .send({ email: signup.email, password: signup.password })
            .expect(200);
          const user = { cookie: login.headers["set-cookie"][0].split(";")[0] };
          await call(user, "get", "/cart").expect(403);
          const enabled = await call(user, "post", "/auth/enable-buying")
            .send({})
            .expect(200);
          assert.deepEqual(enabled.body.data.user.roles, ["BUYER"]);
          await call(user, "post", "/auth/enable-buying")
            .send({ role: "ADMIN" })
            .expect(400);
          await call(user, "post", "/auth/enable-buying").send({}).expect(200);
        }
      },
    );
    await t.test(
      "logistics-only account requires no seller or buyer role and cannot activate itself",
      async () => {
        await request(app).get("/api/logistics/profile").expect(401);
        const p = await call(applicant, "get", "/logistics/profile").expect(
          200,
        );
        assert.equal(p.body.data.provider, null);
        await call(applicant, "get", "/logistics/dashboard").expect(403);
        await call(applicant, "get", "/cart").expect(403);
        await call(applicant, "get", "/admin/logistics/applications").expect(
          403,
        );
        await call(applicant, "post", "/logistics/applications")
          .send({
            details,
            requestedScope: "LOCAL",
            areas: [area],
            dashboardEnabled: true,
          })
          .expect(400);
        application = (
          await call(applicant, "post", "/logistics/applications")
            .send({ details, requestedScope: "LOCAL", areas: [area] })
            .expect(201)
        ).body.data;
        providerId = application.providerId;
        await call(applicant, "post", "/logistics/applications")
          .send({ details, requestedScope: "LOCAL", areas: [area] })
          .expect(409);
        await call(
          applicant,
          "post",
          `/logistics/applications/${application.id}/submit`,
        )
          .send({ consentVersion: LOGISTICS_CONSENT })
          .expect(400);
        await patchReview(admin, application).expect(409);
      },
    );
    await t.test(
      "documents are private and required; optimistic edits reject stale writes",
      async () => {
        await call(other, "patch", `/logistics/applications/${application.id}`)
          .send({
            details,
            requestedScope: "LOCAL",
            areas: [area],
            expectedUpdatedAt: application.updatedAt,
          })
          .expect(404);
        await call(
          applicant,
          "patch",
          `/logistics/applications/${application.id}`,
        )
          .send({
            details,
            requestedScope: "LOCAL",
            areas: [area],
            expectedUpdatedAt: "2000-01-01T00:00:00.000Z",
          })
          .expect(409);
        application = await upload(application, "registrationDocument");
        await call(
          other,
          "get",
          `/logistics/applications/${application.id}/evidence/registrationDocument`,
        ).expect(404);
        await request(app)
          .get(
            `/api/logistics/applications/${application.id}/evidence/registrationDocument`,
          )
          .expect(401);
        const own = await call(
          applicant,
          "get",
          `/logistics/applications/${application.id}/evidence/registrationDocument`,
        ).expect(200);
        assert.match(own.headers["cache-control"], /no-store/);
        application = await upload(application, "operatingPermit");
        assert(!JSON.stringify(application).includes('"key"'));
        application = (
          await call(
            applicant,
            "post",
            `/logistics/applications/${application.id}/submit`,
          )
            .send({ consentVersion: LOGISTICS_CONSENT })
            .expect(200)
        ).body.data;
        await uploadLocked();
        async function uploadLocked() {
          await call(
            applicant,
            "put",
            `/logistics/applications/${application.id}/evidence/operatingPermit`,
          )
            .set("Content-Type", "application/octet-stream")
            .set("X-Evidence-Type", "application/pdf")
            .send(Buffer.from("%PDF-1.7\nSynthetic"))
            .expect(409);
        }
      },
    );
    await t.test(
      "admin approval activates only logistics and approved coverage",
      async () => {
        await db.orm.public.UserRole.create({
          userId: applicant.id,
          role: "ADMIN",
        });
        await patchReview(applicant, application).expect(403);
        await db.orm.public.UserRole.where({
          userId: applicant.id,
          role: "ADMIN",
        }).deleteAll();
        await patchReview(admin, {
          ...application,
          updatedAt: "2000-01-01T00:00:00.000Z",
        }).expect(409);
        await call(
          admin,
          "get",
          `/admin/logistics/applications/${application.id}/evidence/operatingPermit`,
        ).expect(200);
        await patchReview(admin, application).expect(200);
        let profile = (
          await call(applicant, "get", "/logistics/profile").expect(200)
        ).body.data.provider;
        assert.equal(profile.dashboardEnabled, true);
        assert.equal(profile.approvedScope, "LOCAL");
        assert.equal(profile.serviceAreas[0].fee, "500.00");
        const roles = await db.orm.public.UserRole.where({
          userId: applicant.id,
        }).all();
        assert.deepEqual(
          roles.map((r) => r.role),
          ["LOGISTICS_PROVIDER"],
        );
        assert.equal(
          await db.orm.public.SellerProfile.where({
            sellerId: applicant.id,
          }).first(),
          null,
        );
        const dash = (
          await call(applicant, "get", "/logistics/dashboard").expect(200)
        ).body.data;
        assert.equal(dash.areas.length, 1);
        const jobs = await call(applicant, "get", "/logistics/bookings").expect(
          200,
        );
        assert.equal(jobs.body.data.length, 0);
        await call(applicant, "patch", "/logistics/availability")
          .send({ isActive: false })
          .expect(200);
        await call(applicant, "get", "/logistics/dashboard").expect(200);
        await call(applicant, "patch", "/logistics/availability")
          .send({ isActive: true })
          .expect(200);
        assert.equal(
          (await call(applicant, "get", "/logistics/profile").expect(200)).body
            .data.provider.isActive,
          true,
        );
        await call(applicant, "get", "/cart").expect(403);
      },
    );
    await t.test(
      "admin suspension and reactivation are enforced and reject stale decisions",
      async () => {
        let p = (await call(applicant, "get", "/logistics/profile")).body.data
          .provider;
        await call(admin, "patch", `/admin/logistics/providers/${p.id}/access`)
          .send({
            dashboardEnabled: false,
            expectedUpdatedAt: p.updatedAt,
            note: "Temporary test suspension",
          })
          .expect(200);
        await call(applicant, "get", "/logistics/dashboard").expect(403);
        await call(applicant, "patch", "/logistics/availability")
          .send({ isActive: true })
          .expect(403);
        await call(admin, "patch", `/admin/logistics/providers/${p.id}/access`)
          .send({
            dashboardEnabled: true,
            expectedUpdatedAt: p.updatedAt,
            note: "Stale activation rejected",
          })
          .expect(409);
        p = (await call(applicant, "get", "/logistics/profile")).body.data
          .provider;
        await call(admin, "patch", `/admin/logistics/providers/${p.id}/access`)
          .send({
            dashboardEnabled: true,
            expectedUpdatedAt: p.updatedAt,
            note: "Restore temporary test access",
          })
          .expect(200);
      },
    );
    await t.test(
      "expansion remains separate from approved service and returned requests do not disable it",
      async () => {
        expansion = (
          await call(applicant, "post", "/logistics/applications")
            .send({
              details: { ...details, displayName: "Pending changed name" },
              requestedScope: "NATIONAL",
              areas: [{ ...area, region: "" }],
            })
            .expect(201)
        ).body.data;
        assert.equal(expansion.requestType, "EXPANSION");
        let p = (await call(applicant, "get", "/logistics/profile")).body.data
          .provider;
        assert.equal(p.displayName, details.displayName);
        assert.equal(p.approvedScope, "LOCAL");
        assert.equal(p.serviceAreas.length, 1);
        for (const slot of [
          "registrationDocument",
          "operatingPermit",
          "scopeEvidence",
        ])
          expansion = await upload(expansion, slot);
        expansion = (
          await call(
            applicant,
            "post",
            `/logistics/applications/${expansion.id}/submit`,
          )
            .send({ consentVersion: LOGISTICS_CONSENT })
            .expect(200)
        ).body.data;
        await patchReview(admin, expansion, "RETURN").expect(200);
        p = (await call(applicant, "get", "/logistics/profile")).body.data
          .provider;
        assert.equal(p.dashboardEnabled, true);
        assert.equal(p.approvedScope, "LOCAL");
        await call(applicant, "get", "/logistics/dashboard").expect(200);
      },
    );
    await t.test(
      "new approved expansion preserves local coverage and prevents downgrade",
      async () => {
        expansion = (
          await call(applicant, "post", "/logistics/applications")
            .send({
              details,
              requestedScope: "NATIONAL",
              areas: [{ ...area, region: "" }],
            })
            .expect(201)
        ).body.data;
        for (const slot of [
          "registrationDocument",
          "operatingPermit",
          "scopeEvidence",
        ])
          expansion = await upload(expansion, slot);
        expansion = (
          await call(
            applicant,
            "post",
            `/logistics/applications/${expansion.id}/submit`,
          )
            .send({ consentVersion: LOGISTICS_CONSENT })
            .expect(200)
        ).body.data;
        await patchReview(admin, expansion).expect(200);
        const p = (await call(applicant, "get", "/logistics/profile")).body.data
          .provider;
        assert.equal(p.approvedScope, "NATIONAL");
        assert.equal(p.serviceAreas.length, 2);
        await call(applicant, "post", "/logistics/applications")
          .send({ details, requestedScope: "LOCAL", areas: [area] })
          .expect(400);
      },
    );
    await t.test(
      "evidence expiry purges documents without revoking the recorded approval",
      async () => {
        await db.orm.public.LogisticsApplication.where({
          id: application.id,
        }).update({ retentionExpiresAt: new Date(Date.now() - 1000) });
        assert.equal(
          await purgeLogisticsEvidence(db, { profileId: providerId }),
          1,
        );
        await call(
          applicant,
          "get",
          `/logistics/applications/${application.id}/evidence/registrationDocument`,
        ).expect(404);
        assert.equal(
          (
            await db.orm.public.LogisticsApplication.where({
              id: application.id,
            }).first()
          ).state,
          "APPROVED",
        );
        await call(applicant, "get", "/logistics/dashboard").expect(200);
      },
    );
  } finally {
    if (providerId) {
      await db.orm.public.LogisticsApplication.where({
        providerId,
      }).deleteAll();
      await db.orm.public.LogisticsServiceArea.where({
        providerId,
      }).deleteAll();
      await db.orm.public.LogisticsProvider.where({
        id: providerId,
      }).deleteAll();
    }
    for (const id of users) {
      await db.orm.public.AuditLog.where({ actorId: id }).deleteAll();
      await db.orm.public.RefreshToken.where({ userId: id }).deleteAll();
      await db.orm.public.UserRole.where({ userId: id }).deleteAll();
      await db.orm.public.User.where({ id }).deleteAll();
    }
    if (application)
      await db.orm.public.AuditLog.where({
        entityId: application.id,
      }).deleteAll();
    for (const file of await readdir(directory))
      await unlink(join(directory, file));
    await rmdir(directory);
    if (previousDir === undefined) delete process.env.VERIFICATION_STORAGE_DIR;
    else process.env.VERIFICATION_STORAGE_DIR = previousDir;
    if (previousKey === undefined)
      delete process.env.VERIFICATION_ENCRYPTION_KEY;
    else process.env.VERIFICATION_ENCRYPTION_KEY = previousKey;
    await db.close();
  }
});
