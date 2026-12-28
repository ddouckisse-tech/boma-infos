export const signInErrors = {
  credentials: {
    fr: "Identifiants incorrects. Vérifiez votre adresse électronique et votre mot de passe.",
    en: "Incorrect sign-in details. Check your email address and password.",
  },
  code: {
    fr: "Code incorrect ou expiré.",
    en: "Incorrect or expired code.",
  },
  expired: {
    fr: "La vérification a expiré. Recommencez la connexion.",
    en: "Verification has expired. Please sign in again.",
  },
  limited: {
    fr: "Trop de tentatives. Attendez une minute avant de réessayer.",
    en: "Too many attempts. Wait a minute before trying again.",
  },
  unavailable: {
    fr: "Connexion momentanément indisponible. Vérifiez votre accès à Internet ou réessayez dans quelques instants.",
    en: "Sign-in is temporarily unavailable. Check your internet connection or try again shortly.",
  },
};

export type SignInError = keyof typeof signInErrors;
type Step = "password" | "verification";
type AuthResponse = {
  error: { status: number; code?: string } | null;
  data: unknown;
};

// Never expose Better Auth's raw messages. An unknown address, a missing
// credential and an incorrect password must produce the same feedback.
function classifyError(
  { status, code }: NonNullable<AuthResponse["error"]>,
  step: Step
): SignInError {
  if (status === 429) return "limited";
  // Better Auth also returns 401 when it cannot create a session.
  if (status >= 500 || code === "FAILED_TO_CREATE_SESSION")
    return "unavailable";
  if (step === "verification") {
    if (
      code === "INVALID_TWO_FACTOR_COOKIE" ||
      code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"
    )
      return "expired";
    if (
      status === 401 ||
      code === "INVALID_CODE" ||
      code === "INVALID_BACKUP_CODE"
    )
      return "code";
  } else if (
    status === 401 ||
    code === "INVALID_EMAIL_OR_PASSWORD" ||
    code === "INVALID_EMAIL" ||
    code === "INVALID_PASSWORD" ||
    code === "USER_NOT_FOUND" ||
    code === "ACCOUNT_NOT_FOUND" ||
    code === "EMAIL_NOT_VERIFIED"
  )
    return "credentials";
  return "unavailable";
}

/** Only navigate on a verified response shape, never on a proxy's HTML page. */
export async function attemptSignIn(
  request: () => Promise<AuthResponse>,
  { step, admin }: { step: Step; admin: boolean }
): Promise<{ error: SignInError } | { destination: string }> {
  try {
    const { error, data } = await request();
    if (error) return { error: classifyError(error, step) };
    if (data && typeof data === "object") {
      if ("twoFactorRedirect" in data && data.twoFactorRedirect === true) {
        if (step !== "password") return { error: "unavailable" };
        return {
          destination: admin
            ? "/connexion/verification?espace=redaction"
            : "/connexion/verification",
        };
      }
      if ("token" in data && typeof data.token === "string" && data.token) {
        return { destination: admin ? "/redaction" : "/compte" };
      }
    }
  } catch {
    // Transport failures carry no information about the credentials.
  }
  return { error: "unavailable" };
}
