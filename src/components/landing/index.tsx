"use client"

import { LandingNavbar } from "./navbar"
import { LandingHero } from "./hero"
import { StatsStrip } from "./stats-strip"
import { Features } from "./features"
import { HowItWorks } from "./how-it-works"
import { CtaBand } from "./cta-band"
import { LandingFooter } from "./footer"

export function LandingPage({
  onLogin,
  onRegister,
}: {
  onLogin: () => void
  onRegister: () => void
}) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <LandingNavbar onLogin={onLogin} onRegister={onRegister} />
      <main className="flex-1">
        <LandingHero onLogin={onLogin} onRegister={onRegister} />
        <StatsStrip />
        <Features />
        <HowItWorks />
        <CtaBand onRegister={onRegister} />
      </main>
      <LandingFooter />
    </div>
  )
}
