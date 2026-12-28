import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthClient } from "better-auth/client";
import {
  attemptSignIn,
  confirmSignInSession,
  verificationCode,
} from "../lib/sign-in";

const password = { step: "password", admin: true } as const;
const verification = { step: "verification", admin: true } as const;

// Exercise the installed client's error parsing without making HTTP requests.
function mockPasswordResponse(status: number, body: unknown) {
  const client = createAuthClient({
    baseURL: "https://example.invalid",
    fetchOptions: {
      customFetchImpl: async () => Response.json(body, { status }),
    },
  });
  return attemptSignIn(
    () =>
      client.signIn.email({
        email: "example@example.invalid",
        password: "example",
      }),
    password
  );
}

test("wrong password and unknown account have identical feedback", async () => {
  for (const code of [
    "INVALID_EMAIL_OR_PASSWORD",
    "INVALID_PASSWORD",
    "USER_NOT_FOUND",
    "ACCOUNT_NOT_FOUND",
  ]) {
    assert.deepEqual(await mockPasswordResponse(401, { code, message: code }), {
      error: "credentials",
    });
  }
});

test("rate limits, backend problems and session creation errors stay distinct from credential failures", async () => {
  assert.deepEqual(
    await mockPasswordResponse(429, { message: "Too many requests" }),
    {
      error: "limited",
    }
  );
  for (const [status, code] of [
    [401, "FAILED_TO_CREATE_SESSION"],
    [403, "INVALID_ORIGIN"],
    [503, "SERVER_ERROR"],
  ] as const) {
    assert.deepEqual(await mockPasswordResponse(status, { code }), {
      error: "unavailable",
    });
  }
});

test("offline and unexpected success bodies never lead to a private page", async () => {
  for (const options of [password, verification]) {
    assert.deepEqual(
      await attemptSignIn(async () => {
        throw new TypeError("fetch failed");
      }, options),
      { error: "unavailable" }
    );
    for (const data of [null, "<html>error</html>", {}, { token: "" }]) {
      assert.deepEqual(
        await attemptSignIn(async () => ({ error: null, data }), options),
        { error: "unavailable" }
      );
    }
  }
});

test("verification distinguishes invalid codes from expired challenges and rate limits", async () => {
  for (const [status, code, error] of [
    [401, "INVALID_CODE", "code"],
    [401, "INVALID_BACKUP_CODE", "backup"],
    [401, "SESSION_REJECTED", "unavailable"],
    [401, "INVALID_TWO_FACTOR_COOKIE", "expired"],
    [400, "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", "expired"],
    [429, undefined, "limited"],
    [500, "FAILED_TO_CREATE_SESSION", "unavailable"],
  ] as const) {
    assert.deepEqual(
      await attemptSignIn(
        async () => ({ error: { status, code }, data: null }),
        verification
      ),
      { error }
    );
  }
});

test("the verification step preserves the requested area and never forwards arbitrary URLs", async () => {
  for (const admin of [true, false]) {
    const challenge = async () => ({
      error: null,
      data: { twoFactorRedirect: true },
    });
    assert.deepEqual(await attemptSignIn(challenge, { ...password, admin }), {
      destination: admin
        ? "/connexion/verification?espace=redaction"
        : "/connexion/verification",
    });
    for (const options of [password, verification]) {
      assert.deepEqual(
        await attemptSignIn(
          async () => ({
            error: null,
            data: { token: "example", url: "https://example.invalid" },
          }),
          { ...options, admin }
        ),
        { destination: admin ? "/redaction" : "/compte" }
      );
    }
  }
});

test("les codes affichés en deux groupes conservent leurs zéros et leur casse", () => {
  for (const raw of [
    "012345",
    "012 345",
    " 012\u202f345 ",
    "012\u00a0345",
    "012\u200b345",
  ]) {
    assert.equal(verificationCode(raw), "012345");
  }
  for (const raw of ["", "12345", "123456a", "1234567", "123-456", "123 45!"]) {
    assert.equal(verificationCode(raw), null);
  }
  for (const raw of [
    "abcDE-12345",
    "abcDE12345",
    "abcDE 12345",
    "abcDE‑12345",
  ]) {
    assert.equal(verificationCode(raw, true), "abcDE-12345");
  }
  assert.equal(verificationCode("abcde-1234", true), null);
  assert.equal(verificationCode("012345", true), null);
});

test("une session absente ou incohérente ne déclenche pas la redirection de l’admin", async () => {
  const valid = { session: { userId: "a" }, user: { id: "a" } };
  assert.equal(
    await confirmSignInSession(async () => ({ data: valid, error: null })),
    true
  );
  assert.equal(
    await confirmSignInSession(async () => ({
      data: { ...valid, user: { id: "b" } },
      error: null,
    })),
    false
  );
  assert.equal(
    await confirmSignInSession(async () => ({ data: null, error: null })),
    false
  );
  assert.equal(
    await confirmSignInSession(async () => ({
      data: valid,
      error: { status: 503 },
    })),
    false
  );
  assert.equal(
    await confirmSignInSession(async () => {
      throw new Error("offline");
    }),
    false
  );
});
