# Kadenco guest collaboration experiment

This browser-only experiment follows Foldkit’s frontend successor, Effect UI.
Foldkit’s maintainers recommend Effect UI for new projects and are keeping
Foldkit 0.x on critical fixes during the transition. The preview uses the
upstream [`9a74c82` snapshot](https://github.com/Effect-TS/ui/commit/9a74c8278e18ceea2ef0aa153d1b78fb69a8694a)
with Effect `4.2.0`. [Foldkit maintainer announcement](https://foldkit.dev/blog/foldkit-joins-effect) · [Effect UI preview](https://effect.website/blog/effect-ui)

From this directory with Node 26 and npm:

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run dev
```

The demo renders three synthetic states. The rollout review thread accepts a
proposed message and displays it as pending owner review. The build summary
allows viewing, and the requested thread represents a denied grant. A switch
of thread clears any unsent draft. Proposals stay in memory and no request
leaves the browser.

The build uses relative assets. A local headless Edge check mounted it beneath
`/collaborate/` with Kadenco’s current Content Security Policy, verified the
three permission states, confirmed literal rendering of untrusted input, and
observed no API traffic or horizontal overflow at 390 pixels.

Use [the existing browser UI](../../src/collaboration-ui.mts) and
[collaboration server](../../src/collaboration-http.mts) as the compatibility
reference. A production adapter would keep identity and exact host/thread
authorization server-side, preserve same-origin writes and their collaboration
header, and retain generation fencing on snapshot changes. Before replacing
the shipped UI, verify SSE reconnection and revocation, invitation claims,
owner review, attachment controls, and recovery of an uncertain send using the
same receipt identity.
