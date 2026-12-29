"use client";

import { useLayoutEffect, useRef, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ChevronDown,
} from "lucide-react";
import { usePreferences } from "@/components/providers/preferences-provider";
import styles from "./rubrique.module.css";

export function TopicRail({
  children,
  active,
}: {
  children: ReactNode;
  active: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const rail = ref.current;
    const item = rail?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!rail || !item) return;
    // Ne déplacer que le bandeau, sans changer la position verticale du lecteur.
    const box = rail.getBoundingClientRect();
    const target = item.getBoundingClientRect();
    if (target.left < box.left || target.right > box.right) {
      rail.scrollLeft +=
        target.left - box.left - (box.width - target.width) / 2;
    }
  }, [active]);
  return (
    <nav
      ref={ref}
      aria-label="Sous-rubriques / Subsections"
      className={styles.topics}
    >
      <ul>{children}</ul>
    </nav>
  );
}

export function SectionSort({
  recent,
  oldest,
  ascending,
}: {
  recent: string;
  oldest: string;
  ascending: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const english = usePreferences().locale === "en";
  const Icon = ascending ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  const label = ascending
    ? english
      ? "Oldest"
      : "Anciens"
    : english
      ? "Newest"
      : "Récents";
  return (
    <label className={styles.sort} aria-busy={pending}>
      <Icon size={16} aria-hidden="true" />
      <span aria-hidden="true">{label}</span>
      <ChevronDown size={14} aria-hidden="true" />
      <select
        aria-label={english ? "Sort articles" : "Trier les articles"}
        disabled={pending}
        value={ascending ? oldest : recent}
        onChange={(event) => {
          const href = event.currentTarget.value;
          start(() => router.push(href));
        }}
      >
        <option value={recent}>
          {english ? "Newest first" : "Plus récents"}
        </option>
        <option value={oldest}>
          {english ? "Oldest first" : "Plus anciens"}
        </option>
      </select>
    </label>
  );
}
