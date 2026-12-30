import '@fontsource-variable/atkinson-hyperlegible-next/wght.css'
import '@fontsource-variable/atkinson-hyperlegible-mono/wght.css'
import '@xyflow/react/dist/base.css'
import './styles.css'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { type Plan, useAnswer } from './api'
import { AgentStep, AttackStep, FixStep, GraphStep, ProveStep, ScoreStep } from './steps'

const STEPS = [
  ['agent', 'Agent'], ['attack', 'Attack'], ['graph', 'Graph'], ['fix', 'Fix'], ['prove', 'Prove'], ['scorecard', 'Scorecard'],
]

/** The step under the middle of the window. */
function useCurrentStep(): string {
  const [current, setCurrent] = useState(STEPS[0][0])
  useEffect(() => {
    // Looked up each time, because Reset and a new fix replace the sections.
    const update = () => {
      const above = STEPS.filter(([id]) => document.getElementById(id)!.getBoundingClientRect().top < innerHeight / 2)
      setCurrent((above.at(-1) ?? STEPS[0])[0])
    }
    addEventListener('scroll', update, { passive: true })
    addEventListener('resize', update)
    return () => {
      removeEventListener('scroll', update)
      removeEventListener('resize', update)
    }
  }, [])
  return current
}

function Header({ reset }: { reset: () => void }) {
  const current = useCurrentStep()
  return (
    <header className="bar">
      <h1>ChainSentry</h1>
      <nav aria-label="Steps">
        {STEPS.map(([id, name], i) => (
          <a key={id} href={`#${id}`} aria-current={id === current ? 'step' : undefined}>{i + 1} {name}</a>
        ))}
      </nav>
      <button className="quiet" onClick={reset}>Reset</button>
    </header>
  )
}

function Demo() {
  const fix = useAnswer<Plan>('/api/optimise')
  const [chosen, setChosen] = useState<string | null>(null)
  const option = fix.data?.options.find((o) => o.id === chosen) ?? fix.data?.options[0]
  return (
    <>
      <AgentStep />
      <AttackStep />
      <GraphStep />
      <FixStep plan={fix.data} running={fix.running} error={fix.error} ask={fix.ask} option={option} choose={setChosen} />
      {/* A different fix needs its own proof, so results from the last one are cleared. */}
      <ProveStep key={`prove ${option?.id}`} option={option} />
      <ScoreStep key={`score ${option?.id}`} option={option} />
    </>
  )
}

function App() {
  const [visit, setVisit] = useState(0)
  const reset = () => {
    setVisit(visit + 1)
    history.replaceState(null, '', location.pathname)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  return (
    <>
      <Header reset={reset} />
      <main key={visit}><Demo /></main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
