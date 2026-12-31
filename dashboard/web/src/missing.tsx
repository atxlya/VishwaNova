import { Page, show } from './site'

show(
  <Page>
    <section className="band opening opening-tall tone tone-pink">
      <h1>There is no page here</h1>
      <p className="lede">The address may be mistyped, or the page has moved.</p>
      <p className="do"><a className="button cta" href="/">Go to the start page</a><a className="button quiet" href="/app/">Open control room</a></p>
    </section>
  </Page>,
)
