/** The method, who decides what, and what none of it proves. */
import { LabelTiles } from './parts'
import { Page, show } from './site'

const STEPS = [
  { tone: 'sky', name: 'Label the tools', text: 'Every tool gets the labels that fit it, or none. Simple rules suggest them from the tool’s name and description. A person confirms each one, and until then the gateway blocks that tool.' },
  { tone: 'lilac', name: 'Search for paths', text: 'The engine follows what an agent could do after it reads a stranger’s text: open something private and pass it on, or destroy something. Each chain of calls it finds that ends in harm is a path.' },
  { tone: 'pink', name: 'Choose the rules', text: 'Each possible rule has a cost, set by hand, for how much it gets in the way. The engine looks for the cheapest set that closes every path, and rejects any set that breaks a normal task.' },
  { tone: 'violet', name: 'Check every call', text: 'The gateway stands between the agent and its tools. For each call it allows it, blocks it or asks a person. It remembers whether the session has read outside content or opened private data.' },
  { tone: 'mint', name: 'Replay the attacks', text: 'Every path is run again through the real gateway code, with simulated tools, before and after the policy. The normal tasks are run too. The scorecard counts those runs.' },
]
const LIMITS = [
  { name: 'It depends on the labels', text: 'A wrong label gives a wrong result. The example treats the inbox as outside content and not as private. Count it as private too, and no fix keeps every task. The control room has that version to try.' },
  { name: 'It checks where data goes, not what it is', text: 'Private data may go to any address or site on the approved lists. An approved site that passes data on is not noticed.' },
  { name: 'It remembers one session', text: 'If the agent saves something and reads it back in a new session, the gateway no longer knows where it came from.' },
  { name: 'The scripted attacker always obeys', text: 'That tests the policy, not how easily a real model is fooled. The tests with a real model are few, and are shown apart.' },
  { name: 'Costs and risks are set by hand', text: 'They are judgements, not measurements. For a large agent the search stops early, and then says “low cost” and not “lowest cost”.' },
  { name: 'It is not yet in front of real tools', text: 'Today the gateway is code that the replay and the tests call directly. Every tool in the example is a simulation.' },
]

show(
  <Page here="/how/">
    <section className="band opening tone tone-orange">
      <h1>Find the paths. Close them. Keep the work.</h1>
      <p className="lede">An agent is at risk when a stranger’s words can reach a tool that does harm. ChainSentry looks at the tools together, because no single one of them is the problem.</p>
    </section>
    <section className="band" aria-labelledby="steps">
      <h2 id="steps">From tools to a tested policy</h2>
      <ol className="method">{STEPS.map((s) => <li key={s.name} className={`tone tone-${s.tone}`}><h3>{s.name}</h3><p>{s.text}</p></li>)}</ol>
    </section>
    <section className="band split band-on" aria-labelledby="labels">
      <h2 id="labels">Four labels describe the risk</h2>
      <LabelTiles />
    </section>
    <section className="band band-on" aria-labelledby="who">
      <h2 id="who">Who decides what</h2>
      <dl className="deciders">
        <div className="tone tone-ink"><dt>Ordinary code</dt><dd>Finds the paths, chooses the rules and enforces them. The same agent gives the same answer.</dd></div>
        <div className="tone tone-sky"><dt>You</dt><dd>Confirm every label, list the tasks that must work, set the costs, and answer when the gateway asks.</dd></div>
        <div className="no-say"><dt>An AI model</dt><dd>Makes no security decision. If you set a key, Claude may suggest labels. It can add to what the rules found and never clear it.</dd></div>
      </dl>
    </section>
    <section className="band tone tone-yellow" id="limits" aria-labelledby="limits-title">
      <h2 id="limits-title">What it does not prove</h2>
      <p className="lede">On the worked example, the chosen policy blocks every attack path we modelled. That is the whole claim. It does not make an agent secure.</p>
      <dl className="limits">{LIMITS.map((l) => <div key={l.name}><dt>{l.name}</dt><dd>{l.text}</dd></div>)}</dl>
    </section>
    <section className="band closing tone tone-violet">
      <h2>See it on the example agent</h2>
      <p className="do"><a className="button cta" href="/app/">Open control room</a><a className="button quiet" href="/app/?import">Import an agent</a></p>
    </section>
  </Page>,
)
