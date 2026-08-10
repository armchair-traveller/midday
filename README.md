![hero](github.png)

<p align="center">
	<h1 align="center"><b>Midday</b></h1>
<p align="center">
    Your AI-Powered Business Assistant
    <br />
    <br />
    <a href="https://midday.ai">Website</a>
    ·
    <a href="https://github.com/armchair-traveller/midday">Source</a>
    ·
    <a href="https://github.com/armchair-traveller/midday/issues">Issues</a>
  </p>
</p>

<p align="center">
  <a href="https://go.midday.ai/K7GwMoQ">
    <img src="https://img.shields.io/badge/Supabase-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white" alt="Supabase" />
  </a>
</p>

## About Midday

Midday is an all-in-one tool designed to help freelancers, contractors, consultants, and solo entrepreneurs manage their business operations more efficiently. It integrates various functions typically scattered across multiple platforms into a single, cohesive system.


## Features

**Time Tracking**: Allows for live time tracking of projects to boost productivity and collaboration, providing insightful project overviews.<br/>
**Invoicing**: An upcoming feature that will enable users to create web-based invoices, collaborate in real-time, and synchronize projects seamlessly.<br/>
**Magic Inbox**: Automatically matches incoming invoices or receipts to the correct transactions, simplifying financial tracking and organization.<br/>
**Vault**: Secure storage for important files like contracts and agreements, keeping everything in one place for easy access​.<br/>
**Seamless Export**: Facilitates easy export of financial data, packaged neatly in CSV files for accountants.<br/>
**Assistant**: Provides tailored insights into financial situations, helping users understand spending patterns, cut costs, and find documents.<br/>




## Get started

For this fork's narrow self-hosted milestone, follow the
[local runtime runbook](docs/self-hosting/local-development.md). The upstream
documentation remains available at https://docs.midday.ai. Before exposing a
production environment, complete the
[one-region deployment runbook](docs/self-hosting/one-region-deployment.md).

## App Architecture

- Monorepo
- Bun
- React
- TypeScript
- Nextjs
- Supabase
- Shadcn
- Tauri
- Expo
- TailwindCSS

### Hosting

- Supabase (database, storage, realtime, auth)
- Railway (API, Worker, Dashboard)
- Vercel (Website)
- Cloudflare (Engine, CDN/Proxy)

### Services

- Trigger.dev (background jobs)
- Resend (Transactional & Marketing)
- Github Actions (CI/CD)
- GoCardLess (Bank connection EU)
- Plaid (Bank connection in Canada and US)
- Teller (Bank connection in the US)
- OpenPanel (Events and Analytics)
- Polar (legacy payment processing; disabled in this fork)
- Typesense (Search)
- Gemini
- OpenAI

## Repo Activity

![Alt](https://repobeats.axiom.co/api/embed/96aae855e5dd87c30d53c1d154b37cf7aa5a89b3.svg "Repobeats analytics image")

## License

This fork is distributed under the **[GNU Affero General Public License
v3.0](LICENSE)**. The AGPL applies to commercial and non-commercial use; its
terms, including the corresponding-source requirements for modified software
used over a network, still apply.

The upstream maintainers may separately offer alternative commercial licensing.
Any such terms are separate from this fork's AGPL distribution; consult the
[upstream project](https://github.com/midday-ai/midday) for current availability.

See [FORK.md](FORK.md) for this fork's provenance and deployment status.
