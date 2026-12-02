"use client"

import { useState } from "react"
import { LandingNavbar } from "./navbar"
import { LandingHero } from "./hero"
import { StatsStrip } from "./stats-strip"
import { Features } from "./features"
import { HowItWorks } from "./how-it-works"
import { PricingSection } from "./pricing"
import { TestimonialsSection } from "./testimonials"
import { CtaBand } from "./cta-band"
import { LandingFooter } from "./footer"
import { CashPlusModal } from "@/components/shared/cash-plus-modal"

export function LandingPage({
  onLogin,
  onRegister,
  onContact,
}: {
  onLogin: () => void
  onRegister: () => void
  onContact: () => void
}) {
  const [payOpen, setPayOpen] = useState(false)

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <LandingNavbar onLogin={onLogin} onRegister={onRegister} onContact={onContact} />
      <main className="flex-1">
        <LandingHero onLogin={onLogin} onRegister={onRegister} onSubscribe={() => setPayOpen(true)} />
        <StatsStrip />
        <Features />
        <HowItWorks />
        <PricingSection onRegister={onRegister} onSubscribe={() => setPayOpen(true)} />
        <TestimonialsSection onContact={onContact} />
        <CtaBand onRegister={onRegister} />
      </main>
      <LandingFooter onContact={onContact} />
      {/* Cash Plus payment & subscription modal — opened from the pricing
          section, the hero or the CTA band (guest mode: details + steps +
          create-account CTA). */}
      <CashPlusModal
        open={payOpen}
        onOpenChange={setPayOpen}
        mode="guest"
        onRegister={onRegister}
      />
    </div>
  )
}
