import './landing.css'
import { AgentSequencer } from './components/AgentSequencer.tsx'
import { GuardrailsBay } from './components/GuardrailsBay.tsx'
import { HeroWorkbench } from './components/HeroWorkbench.tsx'
import { InitDeck } from './components/InitDeck.tsx'
import { LandingRoot } from './components/LandingRoot.tsx'
import { PluginsMatrix } from './components/PluginsMatrix.tsx'
import { TokenPatchbay } from './components/TokenPatchbay.tsx'

export function Landing() {
  return (
    <LandingRoot>
      <HeroWorkbench />
      <TokenPatchbay />
      <AgentSequencer />
      <GuardrailsBay />
      <PluginsMatrix />
      <InitDeck />
    </LandingRoot>
  )
}
