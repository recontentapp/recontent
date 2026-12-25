import './landing.css'
import { AgentSequencer } from './components/AgentSequencer.tsx'
import { ComponentIntrospection } from './components/ComponentIntrospection.tsx'
import { ConformanceBay } from './components/ConformanceBay.tsx'
import { GuardrailsBay } from './components/GuardrailsBay.tsx'
import { HeroWorkbench } from './components/HeroWorkbench.tsx'
import { InitDeck } from './components/InitDeck.tsx'
import { LandingRoot } from './components/LandingRoot.tsx'
import { PluginApiBay } from './components/PluginApiBay.tsx'
import { PluginsMatrix } from './components/PluginsMatrix.tsx'
import { TokensBay } from './components/TokensBay.tsx'

export function Landing() {
  return (
    <LandingRoot>
      <HeroWorkbench />
      <ConformanceBay />
      <AgentSequencer />
      <TokensBay />
      <ComponentIntrospection />
      <GuardrailsBay />
      <PluginsMatrix />
      <PluginApiBay />
      <InitDeck />
    </LandingRoot>
  )
}
