/** The evidence as a page of its own, so that it can be linked to. */
import { useEffect } from 'react'
import { type Evidence, useAnswer } from './api'
import { Results } from './evidence'
import { Page, show } from './site'

function Proof() {
  const { data, error, ask } = useAnswer<Evidence>('/api/evidence', 'GET')
  useEffect(() => void ask(), [ask])
  return (
    <Page here="/evidence/">
      <section className="band opening opening-short tone tone-ink">
        <h1>Three results, kept apart</h1>
        <p className="lede">Each answers its own question, so their numbers are never added together. Every card names its main limit.</p>
      </section>
      <section className="band evidence-page" aria-label="Results"><Results data={data} error={error} /></section>
      <section className="band split tone tone-sky">
        <h2>Count them again yourself</h2>
        <div className="prose">
          <p>The worked example is computed each time this page opens. The other two are read from the saved runs, which are kept in the project.</p>
          <dl className="commands">
            <div><dt>Replay the worked example</dt><dd><code translate="no">python -m replay examples/office_assistant</code></dd></div>
            <div><dt>Count the saved model runs</dt><dd><code translate="no">python -m live report</code></dd></div>
          </dl>
          <p>Both work offline and need no key. <a href="/how/#limits">Read what was not tested</a>.</p>
        </div>
      </section>
    </Page>
  )
}

show(<Proof />)
