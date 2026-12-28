"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { CheckCircle2, PencilLine, Send, XCircle } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ActionButton } from "@/components/custom/action-button";
import {
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/custom/form-field";
import { MediaPicker } from "@/components/custom/media-picker";
import { formatDateTime, humanError } from "@/lib/private";

/** A datetime-local input displays a wall-clock time, not UTC. */
function localDateInput(timestamp?: number) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(timestamp - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

/**
 * Review of a company deposit — CDC §3.4 (`ReviewPanel`), §4.4 step 4.
 *
 * Three outcomes and no fourth: accept (and publish or schedule), ask for
 * changes with a situated comment, or refuse **with a mandatory reason**.
 * The reason is not merely `required` in the markup — `portal.reject`
 * refuses a short one server-side, so the refusal can never reach the
 * company without an explanation.
 */
export function ReviewPanel({
  submissionId,
  status,
  suggestedCategorySlug,
  categories,
  authors,
  requestedPublishAt,
}: {
  submissionId: Id<"submissions">;
  status: string;
  suggestedCategorySlug: string;
  categories: readonly { value: string; label: string }[];
  authors: readonly { value: string; label: string }[];
  requestedPublishAt?: number;
}) {
  const router = useRouter();
  const viewer = useQuery(api.accounts.me, {});
  // The parent subscribes to the same Convex query. Show the deposited photo
  // that would otherwise be chosen silently on the server.
  const submission = useQuery(api.portal.submission, { id: submissionId });
  const depositedPhoto = submission?.mediaKeys[0] ?? "";
  const startReview = useMutation(api.portal.startReview);
  const requestChanges = useMutation(api.portal.requestChanges);
  const reject = useMutation(api.portal.reject);
  const publish = useMutation(api.portal.publishSubmission);
  const reopen = useMutation(api.portal.reopen);

  const [comment, setComment] = useState("");
  const [reason, setReason] = useState("");
  const [chosenCategory, setCategorySlug] = useState(suggestedCategorySlug);
  const [chosenAuthor, setAuthorSlug] = useState<string>();
  const [heroMediaKey, setHeroMediaKey] = useState("");
  const [schedule, setSchedule] = useState(false);
  const [publishAt, setPublishAt] = useState(() =>
    localDateInput(requestedPublishAt)
  );
  const [dateError, setDateError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (task: () => Promise<void>, success: string) => {
    setBusy(true);
    try {
      await task();
      toast.success(success);
      router.refresh();
    } catch (error) {
      toast.error(humanError(error));
    }
    setBusy(false);
  };

  if (status === "published" || status === "scheduled") {
    return (
      <p className="type-small text-muted-foreground">
        {status === "published"
          ? "Ce dépôt est déjà publié."
          : "Ce dépôt est déjà programmé."}{" "}
        <Link
          className="font-medium text-primary underline"
          href={`/redaction/articles?statut=${status}`}
        >
          Retrouver l’article dans la rédaction
        </Link>
      </p>
    );
  }
  if (
    status !== "submitted" &&
    status !== "in_review" &&
    status !== "rejected"
  ) {
    return (
      <p className="type-small text-muted-foreground">
        {status === "changes_requested"
          ? "En attente de la nouvelle version de l’entreprise."
          : "L’entreprise doit soumettre son brouillon avant toute décision."}
      </p>
    );
  }

  const allowed = categories.filter(
    ({ value }) =>
      viewer &&
      (viewer.roleSlug === "administrateur" ||
        !viewer.sectionSlugs.length ||
        viewer.sectionSlugs.includes(value))
  );
  const category = allowed.find(({ value }) => value === chosenCategory);
  const author = authors.find(
    ({ value }) => value === (chosenAuthor ?? viewer?.authorSlug)
  );
  const confirmPublication = (now: number) => {
    if (busy || !category || !author) return;
    const timestamp = schedule ? new Date(publishAt).getTime() : undefined;
    if (
      timestamp !== undefined &&
      (!Number.isFinite(timestamp) || timestamp <= now)
    ) {
      setDateError("Choisissez une date et une heure à venir.");
      return;
    }
    const question = timestamp
      ? `Programmer ce dépôt pour le ${formatDateTime(timestamp)} (heure de cet appareil)`
      : "Publier ce dépôt maintenant";
    if (
      !window.confirm(
        `${question} dans « ${category.label} » sous la signature de ${author.label} ?`
      )
    )
      return;
    void run(
      async () => {
        await publish({
          id: submissionId,
          categorySlug: category.value,
          authorSlug: author.value,
          heroMediaKey: heroMediaKey || undefined,
          schedule,
          publishAt: timestamp,
        });
      },
      schedule ? "Dépôt programmé." : "Dépôt publié."
    );
  };

  return (
    <div className="grid gap-6">
      {status === "submitted" && (
        <section className="rounded-md border border-border bg-card p-4">
          <h3 className="font-display type-h3">Prendre en charge</h3>
          <p className="mt-1 type-small text-muted-foreground">
            Signalez à la rédaction que vous examinez ce dépôt.
          </p>
          <ActionButton
            type="button"
            className="mt-3"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await startReview({ id: submissionId });
              }, "Dépôt pris en charge.")
            }
          >
            <PencilLine aria-hidden="true" className="size-4" />
            Mettre en revue
          </ActionButton>
        </section>
      )}

      {status === "rejected" ? (
        <section className="rounded-md border border-border bg-card p-4">
          <h3 className="font-display type-h3">Rouvrir</h3>
          <p className="mt-1 type-small text-muted-foreground">
            L’entreprise pourra modifier le dépôt avant de le soumettre à
            nouveau.
          </p>
          <ActionButton
            type="button"
            variant="outline"
            className="mt-3"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await reopen({ id: submissionId });
              }, "Dépôt rouvert.")
            }
          >
            Rouvrir le dépôt
          </ActionButton>
        </section>
      ) : (
        <>
          {viewer?.permissions.includes("articles:publish") && (
            <section className="rounded-md border border-border bg-card p-4">
              <h3 className="flex items-center gap-2 font-display type-h3">
                <CheckCircle2
                  aria-hidden="true"
                  className="size-5 text-success-token"
                />
                {schedule ? "Valider et programmer" : "Valider et publier"}
              </h3>
              <p className="mt-1 type-small text-muted-foreground">
                L’article portera la mention « Contenu partenaire ».
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="Rubrique de publication"
                  required
                  value={category?.value ?? ""}
                  onChange={(event) => setCategorySlug(event.target.value)}
                  options={[
                    {
                      value: "",
                      label: "Choisir une rubrique",
                      disabled: true,
                    },
                    ...allowed,
                  ]}
                />
                <SelectField
                  label="Signature"
                  required
                  value={author?.value ?? ""}
                  onChange={(event) => setAuthorSlug(event.target.value)}
                  options={[
                    {
                      value: "",
                      label: "Choisir une signature",
                      disabled: true,
                    },
                    ...authors,
                  ]}
                />
                <MediaPicker
                  label="Photo de couverture"
                  value={heroMediaKey || depositedPhoto}
                  allowNone={!!heroMediaKey && heroMediaKey !== depositedPhoto}
                  onChange={setHeroMediaKey}
                  className="sm:col-span-2"
                />
                <div className="grid gap-2 sm:col-span-2">
                  <label className="flex items-center gap-2 type-small font-medium touch-target">
                    <input
                      type="checkbox"
                      checked={schedule}
                      onChange={(event) => setSchedule(event.target.checked)}
                      className="size-4"
                    />
                    Programmer pour plus tard
                  </label>
                  {schedule && (
                    <TextField
                      label="Date et heure de publication"
                      type="datetime-local"
                      required
                      hint="Choisissez une date à venir dans le fuseau horaire de cet appareil."
                      error={dateError}
                      value={publishAt}
                      onChange={(event) => {
                        setDateError("");
                        setPublishAt(event.target.value);
                      }}
                    />
                  )}
                </div>
              </div>
              <ActionButton
                type="button"
                className="mt-4"
                disabled={
                  busy || !category || !author || (schedule && !publishAt)
                }
                onClick={() => confirmPublication(Date.now())}
              >
                <Send aria-hidden="true" className="size-4" />
                {schedule ? "Programmer" : "Publier maintenant"}
              </ActionButton>
            </section>
          )}

          <section className="rounded-md border border-warning-token/40 bg-card p-4">
            <h3 className="font-display type-h3">Demander des modifications</h3>
            <TextAreaField
              label="Commentaire à l'entreprise"
              className="mt-3"
              hint="Dix caractères au minimum. Ce texte part tel quel à l'entreprise."
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
            <ActionButton
              type="button"
              variant="outline"
              className="mt-3"
              disabled={busy || comment.trim().length < 10}
              onClick={() =>
                run(async () => {
                  await requestChanges({ id: submissionId, comment });
                  setComment("");
                }, "Modifications demandées.")
              }
            >
              <PencilLine aria-hidden="true" className="size-4" />
              Demander des modifications
            </ActionButton>
          </section>

          <section className="rounded-md border border-destructive/40 bg-card p-4">
            <h3 className="flex items-center gap-2 font-display type-h3">
              <XCircle aria-hidden="true" className="size-5 text-destructive" />
              Refuser
            </h3>
            <TextAreaField
              label="Motif du refus"
              required
              className="mt-3"
              hint="Expliquez votre décision à l’entreprise en dix caractères au minimum."
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <ActionButton
              type="button"
              variant="destructive"
              className="mt-3"
              disabled={busy || reason.trim().length < 10}
              onClick={() =>
                run(async () => {
                  await reject({ id: submissionId, reason });
                  setReason("");
                }, "Dépôt refusé, motif transmis.")
              }
            >
              Refuser le dépôt
            </ActionButton>
          </section>
        </>
      )}
    </div>
  );
}
