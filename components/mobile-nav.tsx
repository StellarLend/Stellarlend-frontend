"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

export type NavLink = {
  key: string;
  href: string;
  label: string;
  external?: boolean;
};

export function MobileNav({ links }: { links: NavLink[] }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  return (
    <div className="sm:hidden">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
        className="btn-ghost whitespace-nowrap px-2 py-1 text-xs"
      >
        {t("menu")}
      </button>
      <nav
        id={menuId}
        aria-label={t("mobileNavigation")}
        hidden={!open}
        className={`absolute right-4 top-full z-20 mt-2 w-56 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-lg border border-[var(--line)] bg-[var(--card)] p-2 text-sm shadow-lg sm:hidden ${
          open ? "flex" : "hidden"
        }`}
      >
        {open &&
          links.map((link) =>
            link.external ? (
              <a
                key={link.key}
                href={link.href}
                onClick={() => setOpen(false)}
                className="rounded px-2 py-1.5 hover:bg-[var(--line)] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
              >
                {link.label}
              </a>
            ) : (
              <Link
                key={link.key}
                href={link.href}
                onClick={() => setOpen(false)}
                className="rounded px-2 py-1.5 hover:bg-[var(--line)] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]"
              >
                {link.label}
              </Link>
            ),
          )}
      </nav>
    </div>
  );
}
