"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { ActionButton } from "@/components/custom/action-button";
import { AuthShell, FormError } from "@/components/custom/auth-shell";
import { TextField } from "@/components/custom/form-field";
import { usePreferences } from "@/components/providers/preferences-provider";
import { authClient } from "@/lib/auth-client";
import { localize } from "@/lib/i18n";
import {
  attemptSignIn,
  confirmSignInSession,
  signInErrors,
  verificationCode,
  type SignInError,
} from "@/lib/sign-in";

/**
 * Second factor — CDC §4.3.
 *
 * Reached only after a correct password, and only for an account that has
 * enrolled. No session exists at this point: Better Auth holds a short-lived
 * challenge cookie and opens the session when, and only when, the code
 * checks out. Five attempts a minute, enforced on the deployment
 * (`convex/auth.ts`).
 */
export default function TwoFactorPage() {
  const admin = useSearchParams().get("espace") === "redaction";
  const login = admin ? "/connexion?espace=redaction" : "/connexion";
  const { locale } = usePreferences();
  const [backup, setBackup] = useState(false);
  const [error, setError] = useState<SignInError | null>(null);
  const [pending, setPending] = useState(false);

  const finish = async () => {
    setPending(true);
    const active = await confirmSignInSession(() =>
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions: { cache: "no-store" },
      })
    );
    if (!active) {
      setError("session");
      setPending(false);
      return;
    }
    // Remount the private provider with the newly issued session cookie.
    window.location.replace(admin ? "/redaction" : "/compte");
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const code = verificationCode(String(fields.get("code") ?? ""), backup);
    if (!code) {
      setError(backup ? "backupFormat" : "format");
      return;
    }
    setPending(true);
    setError(null);
    const result = await attemptSignIn(
      () =>
        backup
          ? authClient.twoFactor.verifyBackupCode({ code })
          : authClient.twoFactor.verifyTotp({ code }),
      {
        step: "verification",
        admin,
      }
    );
    if ("error" in result) {
      setError(result.error);
      setPending(false);
      return;
    }
    await finish();
  };

  const title = localize(locale, {
    fr: "Vérification en deux étapes",
    en: "Two-step verification",
  });
  if (error === "expired" || error === "session") {
    return (
      <AuthShell title={title}>
        <div className="grid gap-5">
          <FormError>{localize(locale, signInErrors[error])}</FormError>
          {error === "session" && (
            <ActionButton
              type="button"
              disabled={pending}
              onClick={() => void finish()}
            >
              {localize(locale, {
                fr: "Vérifier la session",
                en: "Check session",
              })}
            </ActionButton>
          )}
          <Link
            className="font-semibold text-accent underline underline-offset-2"
            href={login}
          >
            {localize(locale, {
              fr: "Revenir à la connexion",
              en: "Return to sign-in",
            })}
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={title}
      intro={
        backup
          ? localize(locale, {
              fr: "Saisissez l'un des codes de secours remis lors de l'activation. Chaque code ne sert qu'une fois.",
              en: "Enter one of the backup codes provided during setup. Each code can only be used once.",
            })
          : localize(locale, {
              fr: "Ouvrez votre application d'authentification et saisissez le code à six chiffres.",
              en: "Open your authenticator app and enter the six-digit code.",
            })
      }
    >
      <form
        method="post"
        onSubmit={submit}
        className="grid gap-5"
        aria-busy={pending}
      >
        <FormError>{error && localize(locale, signInErrors[error])}</FormError>

        <TextField
          key={backup ? "backup" : "totp"}
          label={
            backup
              ? localize(locale, { fr: "Code de secours", en: "Backup code" })
              : localize(locale, {
                  fr: "Code à six chiffres",
                  en: "Six-digit code",
                })
          }
          name="code"
          inputMode={backup ? "text" : "numeric"}
          autoComplete={backup ? "off" : "one-time-code"}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          required
          readOnly={pending}
          className="[&_input]:font-mono [&_input]:tracking-[0.3em]"
        />

        <ActionButton type="submit" disabled={pending} className="w-full">
          <ShieldCheck aria-hidden="true" className="size-4" />
          {pending
            ? localize(locale, { fr: "Vérification…", en: "Verifying…" })
            : localize(locale, { fr: "Valider", en: "Continue" })}
        </ActionButton>

        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setBackup((value) => !value);
            setError(null);
          }}
          className="justify-self-start type-small text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {backup
            ? localize(locale, {
                fr: "Utiliser l'application d'authentification",
                en: "Use the authenticator app",
              })
            : localize(locale, {
                fr: "Utiliser un code de secours",
                en: "Use a backup code",
              })}
        </button>
      </form>
    </AuthShell>
  );
}
