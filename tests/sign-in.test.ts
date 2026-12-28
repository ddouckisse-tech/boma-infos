import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthClient } from "better-auth/client";
import { attemptSignIn } from "../lib/sign-in";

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
    [401, "INVALID_BACKUP_CODE", "code"],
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
