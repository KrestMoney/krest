"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { DropdownMenu, type DropdownItem } from "@/components/interactions/DropdownMenu";

interface NavbarProps {
  network: string;
  activeRoute?: "home" | "demo";
  oracleGuardId?: string;
  redstoneSep40AdapterId?: string;
  agentVaultId?: string;
  defindexStrategyId?: string | null;
  oracleGuardExplorerUrl?: string;
  redstoneAdapterExplorerUrl?: string;
  agentVaultExplorerUrl?: string;
  defindexStrategyExplorerUrl?: string | null;
  oracleGuardLabUrl?: string;
  agentVaultLabUrl?: string;
  walletSlot?: React.ReactNode;
}

const DEMO_NAV_LINKS = [
  { href: "#overview", label: "Overview" },
  { href: "#vault", label: "Vault" },
  { href: "#bench", label: "Agent Bench" },
  { href: "#oracles", label: "Oracles" },
  { href: "#explorer", label: "Explorer" },
];

export function Navbar({
  network,
  activeRoute = "demo",
  oracleGuardId,
  redstoneSep40AdapterId,
  agentVaultId,
  defindexStrategyId,
  oracleGuardExplorerUrl,
  redstoneAdapterExplorerUrl,
  agentVaultExplorerUrl,
  defindexStrategyExplorerUrl,
  oracleGuardLabUrl,
  agentVaultLabUrl,
  walletSlot,
}: NavbarProps) {
  const [dark, setDark] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem("krest-theme");
    const isDark = saved === "dark";
    setDark(isDark);
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.setAttribute("data-theme", next ? "dark" : "light");
    window.localStorage.setItem("krest-theme", next ? "dark" : "light");
  };

  const contractItems: DropdownItem[] = [
    ...(agentVaultExplorerUrl
      ? [
          {
            label: "AgentVault · Stellar Expert",
            sublabel: agentVaultId,
            href: agentVaultExplorerUrl,
            external: true,
          },
        ]
      : []),
    ...(oracleGuardExplorerUrl
      ? [
          {
            label: "OracleGuard · Stellar Expert",
            sublabel: oracleGuardId,
            href: oracleGuardExplorerUrl,
            external: true,
          },
        ]
      : []),
    ...(redstoneAdapterExplorerUrl
      ? [
          {
            label: "RedStoneSep40Adapter · Stellar Expert",
            sublabel: redstoneSep40AdapterId,
            href: redstoneAdapterExplorerUrl,
            external: true,
          },
        ]
      : []),
    ...(defindexStrategyExplorerUrl
      ? [
          {
            label: "DeFindex Blend v2 Strategy · Stellar Expert",
            sublabel: defindexStrategyId ?? undefined,
            href: defindexStrategyExplorerUrl,
            external: true,
          },
        ]
      : []),
    ...(agentVaultLabUrl
      ? [
          {
            label: "AgentVault · Stellar Lab",
            sublabel: "Inspect XDR & invoke methods",
            href: agentVaultLabUrl,
            external: true,
          },
        ]
      : []),
    ...(oracleGuardLabUrl
      ? [
          {
            label: "OracleGuard · Stellar Lab",
            sublabel: "Inspect SEP-40 feed config",
            href: oracleGuardLabUrl,
            external: true,
          },
        ]
      : []),
  ];

  return (
    <header className="sticky top-0 z-40 bg-card border-b border-border">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Left: Brand Lockup */}
        <div className="flex items-center gap-3 min-w-0">
          <a href="#overview" className="flex items-center shrink-0">
            <img
              src={
                dark
                  ? "/brand/logos/krest-lockup-dark.svg"
                  : "/brand/logos/krest-lockup-light.svg"
              }
              alt="Krest"
              className="h-8 w-auto"
            />
          </a>
          <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary border border-border text-xs font-mono uppercase text-muted">
            <span className="w-2 h-2 rounded-full bg-settled" />
            {network} · P30
          </span>
        </div>

        {/* Center: Desktop Nav */}
        <nav className="hidden lg:flex items-center gap-1" aria-label="Primary">
          <Link
            href="/"
            className={`px-3 py-1.5 rounded-xl text-sm font-medium transition-colors ${
              activeRoute === "home"
                ? "bg-secondary text-ink font-semibold"
                : "text-muted hover:text-ink hover:bg-secondary"
            }`}
          >
            My Treasury
          </Link>
          <Link
            href="/demo"
            className={`px-3 py-1.5 rounded-xl text-sm font-medium transition-colors ${
              activeRoute === "demo"
                ? "bg-secondary text-ink font-semibold"
                : "text-muted hover:text-ink hover:bg-secondary"
            }`}
          >
            1-Click Demo
          </Link>
          {activeRoute === "demo" &&
            DEMO_NAV_LINKS.slice(2).map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="px-3 py-1.5 rounded-xl text-sm font-medium text-muted hover:text-ink hover:bg-secondary transition-colors"
              >
                {link.label}
              </a>
            ))}
          {activeRoute === "home" && (
            <>
              <a
                href="#oracles"
                className="px-3 py-1.5 rounded-xl text-sm font-medium text-muted hover:text-ink hover:bg-secondary transition-colors"
              >
                Oracles
              </a>
              <a
                href="#explorer"
                className="px-3 py-1.5 rounded-xl text-sm font-medium text-muted hover:text-ink hover:bg-secondary transition-colors"
              >
                Explorer
              </a>
            </>
          )}
        </nav>

        {/* Right: Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {walletSlot}
          {contractItems.length > 0 && (
            <div className="hidden sm:block">
              <DropdownMenu triggerLabel="Contracts" items={contractItems} />
            </div>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            data-interactive="true"
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-secondary text-ink border border-border hover:border-accent transition-colors"
          >
            {dark ? "Light" : "Dark"}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileOpen}
            className="lg:hidden px-3 py-1.5 rounded-xl text-xs font-medium bg-secondary text-ink border border-border"
          >
            {mobileOpen ? "Close" : "Menu"}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-border bg-card px-4 py-3 space-y-1">
          <Link
            href="/"
            onClick={() => setMobileOpen(false)}
            className="block px-3 py-2 rounded-xl text-sm font-medium text-ink hover:bg-secondary"
          >
            My Treasury
          </Link>
          <Link
            href="/demo"
            onClick={() => setMobileOpen(false)}
            className="block px-3 py-2 rounded-xl text-sm font-medium text-ink hover:bg-secondary"
          >
            1-Click Demo
          </Link>
          {activeRoute === "demo" &&
            DEMO_NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="block px-3 py-2 rounded-xl text-sm font-medium text-muted hover:text-ink hover:bg-secondary"
              >
                {link.label}
              </a>
            ))}
        </div>
      )}
    </header>
  );
}
