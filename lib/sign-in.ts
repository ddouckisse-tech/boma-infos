export const signInErrors = {
  credentials: {
    fr: "Identifiants incorrects. Vérifiez votre adresse électronique et votre mot de passe.",
    en: "Incorrect sign-in details. Check your email address and password.",
  },
  code: {
    fr: "Code incorrect ou expiré. Vérifiez l’heure de votre téléphone et utilisez le dernier code affiché pour BOMA Infos.",
    en: "Incorrect or expired code. Check your phone’s clock and enter the latest code for BOMA Infos.",
  },
  backup: {
    fr: "Code de secours incorrect ou déjà utilisé. Vérifiez les majuscules ou choisissez un autre code.",
    en: "Incorrect or previously used backup code. Check the letter case or use a different code.",
  },
  format: {
    fr: "Saisissez les six chiffres de l’application d’authentification, y compris les zéros au début.",
    en: "Enter all six digits from the authenticator app, including leading zeros.",
  },
  backupFormat: {
    fr: "Saisissez les dix caractères du code de secours. Le tiret est facultatif.",
    en: "Enter all ten characters of your backup code. The hyphen is optional.",
  },
  session: {
    fr: "Code accepté, mais la session n’a pas pu être confirmée. Autorisez les cookies de BOMA Infos puis réessayez.",
    en: "Code accepted, but the session could not be confirmed. Allow cookies for BOMA Infos and retry.",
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
    if (code === "INVALID_BACKUP_CODE") return "backup";
    if (code === "INVALID_CODE" || code === "OTP_HAS_EXPIRED") return "code";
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

/** Remove display separators only. Keep leading zeros and backup code case. */
export function verificationCode(value: string, backup = false) {
  const compact = value.replace(/[\s\u200b]/gu, "");
  if (!backup) return /^\d{6}$/.test(compact) ? compact : null;
  const parts = /^([a-zA-Z0-9]{5})[-\u2010\u2011\u2013]?([a-zA-Z0-9]{5})$/.exec(
    compact
  );
  return parts ? parts[1] + "-" + parts[2] : null;
}

/** Never resubmit a consumed challenge to recover from a session read failure. */
export async function confirmSignInSession(
  read: () => Promise<{
    data: { session: { userId: string }; user: { id: string } } | null;
    error: unknown;
  }>
) {
  try {
    const { data, error } = await read();
    return !error && !!data?.user?.id && data.session?.userId === data.user.id;
  } catch {
    return false;
  }
}
