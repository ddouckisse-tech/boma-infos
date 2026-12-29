"use client";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Users, Megaphone } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { OfficeSection } from "./office-header";
import { ActionButton } from "./action-button";
import { humanError } from "@/lib/private";
const input =
  "block w-full mt-1 rounded-lg border border-border p-3 bg-background text-base";
export function EditorialSettings() {
  const data = useQuery(api.settings.editorialSettings, {});
  const byline = useMutation(api.settings.saveByline);
  const announce = useMutation(api.settings.saveAnnouncement);
  const [selected, select] = useState("");
  const [pending, setPending] = useState(false);
  if (!data) return <p>Chargement des signatures et du bandeau…</p>;
  const author = data.authors.find((a) => a.slug === selected);
  const banner = data.announcement;
  return (
    <>
      <OfficeSection
        id="signatures"
        icon={Users}
        title="Signatures de la rédaction"
        description="Le nom public peut désigner une personne ou une équipe. Le renommer modifie tous les articles signés par ce profil. Pour un seul article, changez sa signature dans l’éditeur."
      >
        <label>
          Profil
          <select
            className={input}
            value={selected}
            onChange={(e) => select(e.target.value)}
            disabled={pending}
          >
            <option value="">＋ Nouvelle signature</option>
            {data.authors.map((a) => (
              <option key={a.slug} value={a.slug}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <form
          key={selected}
          className="mt-4 grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            setPending(true);
            try {
              const id = await byline({
                slug: author?.slug,
                name: String(values.get("name")),
                role: String(values.get("role")),
                bio: String(values.get("bio")),
              });
              select(id);
              toast.success(
                "Signature enregistrée. Elle est disponible dans les articles."
              );
            } catch (error) {
              toast.error(humanError(error));
            } finally {
              setPending(false);
            }
          }}
        >
          <label>
            Nom affiché
            <input
              name="name"
              className={input}
              required
              maxLength={100}
              defaultValue={author?.name}
              placeholder="La rédaction de BOMA Infos"
            />
          </label>
          <label>
            Fonction
            <input
              name="role"
              className={input}
              maxLength={100}
              defaultValue={author?.role ?? "Rédaction"}
            />
          </label>
          <label>
            Biographie
            <textarea
              name="bio"
              className={input}
              maxLength={1500}
              defaultValue={author?.bio}
            />
          </label>
          <ActionButton type="submit" disabled={pending}>
            {author ? "Modifier cette signature" : "Créer la signature"}
          </ActionButton>
        </form>
      </OfficeSection>
      <OfficeSection
        id="bandeau"
        icon={Megaphone}
        title="Bandeau d’annonce"
        description="Sous le menu de la page d’accueil. La mise à jour apparaît au prochain rafraîchissement du journal."
      >
        <form
          className="grid gap-4"
          key={JSON.stringify(banner)}
          onSubmit={async (e) => {
            e.preventDefault();
            const v = new FormData(e.currentTarget);
            setPending(true);
            try {
              await announce({
                announcement: {
                  enabled: v.has("enabled"),
                  label: String(v.get("label")),
                  message: String(v.get("message")),
                  href: String(v.get("href")),
                },
              });
              toast.success("Bandeau enregistré.");
            } catch (error) {
              toast.error(humanError(error));
            } finally {
              setPending(false);
            }
          }}
        >
          <label className="flex items-center gap-2">
            <input
              className="size-5"
              type="checkbox"
              name="enabled"
              defaultChecked={banner?.enabled}
            />
            Afficher le bandeau
          </label>
          <label>
            Libellé
            <input
              name="label"
              maxLength={30}
              className={input}
              defaultValue={banner?.label ?? "À suivre"}
            />
          </label>
          <label>
            Message
            <textarea
              name="message"
              maxLength={240}
              className={input}
              defaultValue={banner?.message}
            />
          </label>
          <label>
            Adresse du lien (facultative)
            <input
              type="url"
              name="href"
              className={input}
              placeholder="https://…"
              defaultValue={banner?.href}
            />
          </label>
          <ActionButton type="submit" disabled={pending}>
            Enregistrer le bandeau
          </ActionButton>
        </form>
      </OfficeSection>
    </>
  );
}
